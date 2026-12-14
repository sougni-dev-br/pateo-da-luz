// Relatório por atendente (docs/pdv/PLANO_RELATORIOS.md §3.6). Venda e itens vão para quem lançou; mesas e tempo para
// quem abriu; descontos, cancelamentos e transferências para quem fez. Sem classificação: ordem alfabética.
import type { Prisma } from "@prisma/client";

import { prisma } from "../../../config/database.js";
import { arredondar, comoTexto, dinheiro, percentualDe, somar, ZERO, type Dinheiro } from "../../../shared/dinheiro.js";
import type { Autor } from "../pdv.erros.js";
import { acoesDo, ajustesDoRecorte, exigirDetalhe, nomesDe, revelaVenda } from "./conferencia.service.js";
import { herdarAutores } from "./herdados.js";
import { pedidosDoRecorte } from "./numeros.js";
import { caixaAbertoQueEsconde, doPeriodo, periodoDoRelatorio, type FiltroDoPainel } from "./painel.service.js";

/** A marca "fora do padrão" só vale com volume mínimo e a partir do dobro do normal (P9). */
const CONTAS_PARA_COMPARAR = 20;
const VEZES_O_NORMAL = 2;
const ACOES_POR_PESSOA = 50;

type Soma = { quantos: number; valor: Dinheiro };
const nada = (): Soma => ({ quantos: 0, valor: ZERO });
const mais = (soma: Soma, valor: Dinheiro, quantos = 1): Soma => ({ quantos: soma.quantos + quantos, valor: somar(soma.valor, valor) });

type Pessoa = {
  contas: Set<string>;
  venda: Dinheiro; itens: Dinheiro; lancado: Dinheiro;
  mesas: number; liquidoDasMesas: Dinheiro; clientes: number; minutos: number[];
  cancelado: Soma; descontos: Soma; cortesias: Soma; taxa: Soma;
  /** A parte do cancelado e do desconto que caiu em item que a própria pessoa lançou: é o que entra na taxa. */
  canceladoProprio: Dinheiro; descontoProprio: Dinheiro;
  perdas: number; depoisDaPreConta: number; estornos: number;
  transferidos: number; trocasDeMesa: number; juncoes: number; autorizou: number;
};

const pessoaVazia = (): Pessoa => ({
  contas: new Set(), venda: ZERO, itens: ZERO, lancado: ZERO,
  mesas: 0, liquidoDasMesas: ZERO, clientes: 0, minutos: [],
  cancelado: nada(), descontos: nada(), cortesias: nada(), taxa: nada(), canceladoProprio: ZERO, descontoProprio: ZERO,
  perdas: 0, depoisDaPreConta: 0, estornos: 0, transferidos: 0, trocasDeMesa: 0, juncoes: 0, autorizou: 0,
});

function mediana(valores: number[]) {
  if (!valores.length) return null;
  const ordem = [...valores].sort((a, b) => a - b);
  const meio = Math.floor(ordem.length / 2);
  return ordem.length % 2 ? ordem[meio] : (ordem[meio - 1] + ordem[meio]) / 2;
}

/** Abertura de cada comanda, valendo a mais antiga entre ela e as que foram juntadas nela. */
async function aberturas(comandas: Map<string, Date>) {
  const raiz = new Map([...comandas.keys()].map((id) => [id, id]));
  const inicio = new Map(comandas);
  let procurar = [...comandas.keys()];
  while (procurar.length) {
    const juntadas = await prisma.pdvComanda.findMany({ where: { juntadaEmId: { in: procurar } }, select: { id: true, juntadaEmId: true, abertaEm: true } });
    procurar = [];
    for (const j of juntadas) {
      if (raiz.has(j.id)) continue;
      const destino = raiz.get(j.juntadaEmId!)!;
      raiz.set(j.id, destino);
      if (j.abertaEm < inicio.get(destino)!) inicio.set(destino, j.abertaEm);
      procurar.push(j.id);
    }
  }
  return inicio;
}

async function dados(where: Prisma.PdvPedidoWhereInput) {
  const fechado: Prisma.PdvPedidoWhereInput = { AND: [where, { status: "FECHADO" }] };
  const [vendidos, lancados, contasDe, fechadas, cancelados, ajustes, descontados] = await Promise.all([
    prisma.pdvItemPedido.groupBy({
      by: ["operadorId", "unidade"], where: { status: "ATIVO", pedido: fechado },
      _sum: { quantidade: true, valorBruto: true, descontoRateado: true, acrescimoRateado: true }, _count: { _all: true },
    }),
    prisma.pdvItemPedido.groupBy({ by: ["operadorId"], where: { pedido: where }, _sum: { valorBruto: true } }),
    prisma.pdvItemPedido.groupBy({ by: ["operadorId", "pedidoId"], where: { status: "ATIVO", pedido: fechado } }),
    prisma.pdvPedido.findMany({
      where: fechado,
      select: {
        id: true, refeitoDeId: true, comandaId: true, fechadoEm: true, subtotal: true, descontoValor: true, acrescimoValor: true,
        taxaServicoPercentual: true, taxaServicoRemovida: true,
        comanda: { select: { mesaId: true, cartao: true, abertaPorId: true, abertaEm: true, pessoas: true, pessoasInformadas: true } },
        itens: { where: { status: "ATIVO", cortesia: true }, select: { id: true, produtoId: true, lancadoEm: true, valorBruto: true } },
      },
    }),
    // Os itens que saíram: os cancelados um a um e os de uma conta cancelada inteira (antes ou depois de paga).
    prisma.pdvItemPedido.findMany({
      where: { pedido: where, OR: [{ status: { in: ["CANCELADO", "PERDA"] } }, { pedido: { status: "CANCELADO" } }] },
      select: { id: true, pedidoId: true, operadorId: true, status: true, valorBruto: true },
    }),
    prisma.pdvAjusteAuditoria.findMany({
      where: ajustesDoRecorte(where), orderBy: [{ em: "asc" }, { id: "asc" }],
      select: { tipo: true, usuarioId: true, supervisorId: true, pedidoId: true, itemId: true, valorDepois: true, detalhe: true },
    }),
    // A parte de cada item no desconto da conta (a cortesia é o desconto do próprio item e fica à parte).
    prisma.pdvItemPedido.findMany({
      where: { status: "ATIVO", cortesia: false, descontoRateado: { gt: 0 }, pedido: fechado },
      select: { pedidoId: true, operadorId: true, descontoRateado: true },
    }),
  ]);
  return { vendidos, lancados, contasDe, fechadas, cancelados, ajustes, descontados };
}

/** Conta da mesa. A ficha que paga a própria conta não conta como mesa: quatro fichas não são quatro mesas. */
const ehDeMesa = (c: { mesaId: string | null; cartao: number | null }) => c.mesaId !== null && c.cartao === null;

async function somarPorPessoa(where: Prisma.PdvPedidoWhereInput) {
  const { vendidos, lancados, contasDe, fechadas, cancelados, ajustes, descontados } = await dados(where);
  const pessoas = new Map<string, Pessoa>();
  const de = (id: string) => {
    const achada = pessoas.get(id) ?? pessoaVazia();
    pessoas.set(id, achada);
    return achada;
  };

  for (const v of vendidos) {
    const p = de(v.operadorId);
    p.venda = somar(p.venda, (v._sum.valorBruto ?? ZERO).minus(v._sum.descontoRateado ?? ZERO).plus(v._sum.acrescimoRateado ?? ZERO));
    // Venda por peso conta como um item: somar quilos com unidades não diz nada.
    p.itens = somar(p.itens, v.unidade === "KG" ? dinheiro(v._count._all) : v._sum.quantidade ?? ZERO);
  }
  for (const l of lancados) de(l.operadorId).lancado = l._sum.valorBruto ?? ZERO;
  for (const c of contasDe) de(c.operadorId).contas.add(c.pedidoId);

  // Quem fez por último é quem responde pelo que está na conta fechada.
  const autorDe = (tipo: string, chave: "pedidoId" | "itemId") =>
    new Map(ajustes.filter((a) => a.tipo === tipo).map((a) => [a[chave]!, a.usuarioId]));
  const { doDesconto, daCortesia } = await herdarAutores(fechadas, autorDe("DESCONTO", "pedidoId"), autorDe("CORTESIA", "itemId"));
  const daTaxa = autorDe("REMOCAO_TAXA_SERVICO", "pedidoId");

  for (const item of descontados) {
    if (doDesconto.get(item.pedidoId) !== item.operadorId) continue;
    const p = de(item.operadorId);
    p.descontoProprio = somar(p.descontoProprio, item.descontoRateado);
  }

  const inicio = await aberturas(new Map(fechadas.filter((f) => ehDeMesa(f.comanda)).map((f) => [f.comandaId, f.comanda.abertaEm])));
  const comandasContadas = new Set<string>();
  for (const f of fechadas) {
    const abriu = de(f.comanda.abertaPorId);
    abriu.contas.add(f.id);
    const cortesia = somar(ZERO, ...f.itens.map((i) => i.valorBruto));
    if (ehDeMesa(f.comanda)) {
      abriu.mesas += 1;
      abriu.liquidoDasMesas = somar(abriu.liquidoDasMesas, f.subtotal.minus(f.descontoValor).plus(f.acrescimoValor));
      abriu.minutos.push(Math.max(0, Math.round((f.fechadoEm!.getTime() - inicio.get(f.comandaId)!.getTime()) / 60_000)));
      if (!comandasContadas.has(f.comandaId) && f.comanda.pessoasInformadas) abriu.clientes += f.comanda.pessoas;
      comandasContadas.add(f.comandaId);
    }
    const desconto = f.descontoValor.minus(cortesia);
    const aplicou = doDesconto.get(f.id);
    if (aplicou && !desconto.isZero()) de(aplicou).descontos = mais(de(aplicou).descontos, desconto);
    for (const item of f.itens) {
      const deu = daCortesia.get(item.id);
      if (deu) de(deu).cortesias = mais(de(deu).cortesias, item.valorBruto);
    }
    const tirou = daTaxa.get(f.id);
    if (tirou && f.taxaServicoRemovida) de(tirou).taxa = mais(de(tirou).taxa, percentualDe(f.subtotal.minus(cortesia), f.taxaServicoPercentual));
  }

  const comAjusteProprio = new Set(ajustes.filter((a) => a.tipo === "CANCELAMENTO_ITEM").map((a) => a.itemId));
  const canceladoDe = new Map(cancelados.map((i) => [i.id, i]));
  for (const a of ajustes) {
    const p = de(a.usuarioId);
    if (a.supervisorId && a.supervisorId !== a.usuarioId) de(a.supervisorId).autorizou += 1;
    const parte = (a.detalhe as { parte?: number } | null)?.parte;
    if (a.tipo === "CANCELAMENTO_ITEM") {
      const item = canceladoDe.get(a.itemId!);
      if (!item) continue;
      p.cancelado = mais(p.cancelado, item.valorBruto);
      if (item.operadorId === a.usuarioId) p.canceladoProprio = somar(p.canceladoProprio, item.valorBruto);
      if (item.status === "PERDA") p.perdas += 1;
    } else if (a.tipo === "CANCELAMENTO_PEDIDO" || (a.tipo === "CANCELAMENTO_NOTA" && !parte)) {
      for (const item of cancelados.filter((i) => i.pedidoId === a.pedidoId && !comAjusteProprio.has(i.id))) {
        p.cancelado = mais(p.cancelado, item.valorBruto);
        if (item.operadorId === a.usuarioId) p.canceladoProprio = somar(p.canceladoProprio, item.valorBruto);
        if (item.status === "PERDA") p.perdas += 1;
      }
    } else if (a.tipo === "ESTORNO_PAGAMENTO") p.estornos += 1;
    else if (a.tipo === "TRANSFERENCIA_ITEM") p.transferidos += 1;
    else if (a.tipo === "TRANSFERENCIA_MESA") p.trocasDeMesa += 1;
    else if (a.tipo === "JUNCAO") p.juncoes += 1;
  }
  return pessoas;
}

const percentual = (parte: Dinheiro, todo: Dinheiro) => (todo.isZero() ? null : arredondar(parte.times(100).div(todo)).toNumber());

export async function relatorioDeAtendentes(filtro: FiltroDoPainel, autor: Autor) {
  await exigirDetalhe(autor);
  const { topo, recorte } = await periodoDoRelatorio(filtro);
  const where = pedidosDoRecorte(recorte);
  const [pessoas, acoes, caixaAbertoDesde] = await Promise.all([somarPorPessoa(where), acoesDo(where), caixaAbertoQueEsconde(recorte, autor)]);
  const ocultar = caixaAbertoDesde !== null;
  const nome = await nomesDe([...pessoas.keys(), ...acoes.flatMap((a) => [a.quemId, a.supervisorId])]);

  const medidas = [...pessoas].map(([id, p]) => ({
    id, p, contas: p.contas.size,
    // Sem conta fechada não há volume: a taxa não é calculada nem puxa o normal da casa.
    cancelado: p.contas.size ? percentual(p.canceladoProprio, p.lancado) : null,
    desconto: p.contas.size ? percentual(p.descontoProprio, p.venda) : null,
    depoisDaPreConta: acoes.filter((a) => a.quemId === id && a.depoisDaPreConta).length,
  }));
  const normal = {
    cancelado: mediana(medidas.flatMap((m) => (m.cancelado === null ? [] : [m.cancelado]))),
    desconto: mediana(medidas.flatMap((m) => (m.desconto === null ? [] : [m.desconto]))),
  };
  // Com o normal em zero não há "dobro": uma única ação não vira marca.
  const fora = (valor: number | null, base: number | null, contas: number) =>
    !ocultar && contas >= CONTAS_PARA_COMPARAR && valor !== null && base !== null && base > 0 && valor >= base * VEZES_O_NORMAL;
  const valor = (v: Dinheiro) => (ocultar ? null : comoTexto(v));
  const livre = (s: Soma) => ({ quantos: s.quantos, valor: comoTexto(s.valor) });

  return {
    periodo: doPeriodo(recorte),
    ...topo,
    valoresOcultos: ocultar,
    caixaAbertoDesde,
    contasParaComparar: CONTAS_PARA_COMPARAR,
    normal: ocultar ? { cancelado: null, desconto: null } : normal,
    pessoas: medidas
      .map(({ id, p, contas, cancelado, desconto, depoisDaPreConta }) => {
        const dela = acoes.filter((a) => a.quemId === id);
        const tempo = mediana(p.minutos);
        return {
          id, nome: nome(id)!, contas,
          venda: valor(p.venda), itens: p.itens.toString(),
          mesas: {
            mesas: p.mesas, clientes: p.clientes,
            ticket: p.mesas ? valor(arredondar(p.liquidoDasMesas.div(p.mesas))) : null,
            minutos: tempo === null ? null : Math.round(tempo),
          },
          cancelado: { ...livre(p.cancelado), percentual: ocultar ? null : cancelado, fora: fora(cancelado, normal.cancelado, contas) },
          descontos: { ...livre(p.descontos), percentual: ocultar ? null : desconto, fora: fora(desconto, normal.desconto, contas) },
          cortesias: livre(p.cortesias),
          taxaRemovida: { quantos: p.taxa.quantos, valor: valor(p.taxa.valor) },
          perdas: p.perdas, depoisDaPreConta, estornos: p.estornos,
          transferidos: p.transferidos, trocasDeMesa: p.trocasDeMesa, juncoes: p.juncoes, autorizou: p.autorizou,
          quantasAcoes: dela.length,
          acoes: dela.slice(0, ACOES_POR_PESSOA).map((a) => ({
            id: a.id, em: a.em, conta: a.conta, titulo: a.titulo, verbo: a.verbo, motivo: a.motivo, depoisDaPreConta: a.depoisDaPreConta,
            valor: ocultar && revelaVenda(a.tipos) ? null : comoTexto(a.valor),
            quem: nome(a.quemId)!, autorizou: nome(a.supervisorId),
          })),
        };
      })
      .sort((a, b) => a.nome.localeCompare(b.nome, "pt-BR")),
  };
}
