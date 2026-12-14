// Pagamentos e cancelamentos e descontos (docs/pdv/PLANO_RELATORIOS.md §3.7 e §4). Só para quem aprova relatórios.
// Os pagamentos revelam quanto se vendeu: com caixa aberto no período, quem não confere caixa não os recebe.
import type { PdvAjusteTipo, PdvFormaPagamento, Prisma } from "@prisma/client";

import { prisma } from "../../../config/database.js";
import { comoTexto, somar, ZERO, type Dinheiro } from "../../../shared/dinheiro.js";
import { diaEmSaoPaulo, horaEmSaoPaulo } from "../../../shared/fuso-sp.js";
import { ErroDoPdv, invalido, type Autor } from "../pdv.erros.js";
import { pessoas as pessoasPorId, temPermissao } from "../pessoas.service.js";
import { celula, LIMITE_DO_CSV } from "../rastreabilidade.service.js";
import { NOME_DA_FORMA } from "../resumo.texto.js";
import { registrarNaTrilha } from "../trilha.service.js";
import { numerosDo, pedidosDoRecorte } from "./numeros.js";
import { caixaAbertoQueEsconde, doPeriodo, periodoDoRelatorio, type FiltroDoPainel } from "./painel.service.js";

const COM_CARTAO: PdvFormaPagamento[] = ["CREDITO", "DEBITO", "VALE_ALIMENTACAO", "VALE_REFEICAO"];

export async function exigirDetalhe(autor: Autor) {
  if (!(await temPermissao(autor.userId, "pdv-relatorios", "approve"))) throw new ErroDoPdv(403, "Sem permissão para ver este relatório.");
}

const CONTA = { select: { numero: true, cartao: true, mesa: { select: { numero: true } } } } as const;
function nomeDaConta(comanda: { cartao: number | null; mesa: { numero: number } | null }) {
  if (comanda.mesa) return comanda.cartao !== null ? `Mesa ${comanda.mesa.numero} · Comanda ${comanda.cartao}` : `Mesa ${comanda.mesa.numero}`;
  return comanda.cartao !== null ? `Comanda ${comanda.cartao}` : "Balcão";
}

export async function nomesDe(ids: Array<string | null | undefined>) {
  const lista = await pessoasPorId([...new Set(ids.filter((id): id is string => Boolean(id)))]);
  const nomes = new Map(lista.map((p) => [p.id, p.nome]));
  return (id: string | null | undefined) => (id ? nomes.get(id) ?? "pessoa removida" : null);
}

async function pagamentosDoRecorte(where: Prisma.PdvPedidoWhereInput) {
  const [linhas, credenciadoras] = await Promise.all([
    prisma.pdvPagamento.findMany({
      where: { pedido: where },
      orderBy: [{ lancadoEm: "desc" }, { id: "desc" }],
      select: {
        id: true, pedidoId: true, forma: true, valor: true, trocoValor: true, status: true, lancadoEm: true, operadorId: true,
        bandeira: true, nsu: true, autorizacao: true, cnpjCredenciadora: true,
        maquininha: { select: { nome: true, credenciadora: { select: { nome: true } } } },
        caixa: { select: { responsavelId: true, pontoCaixa: { select: { nome: true } }, turno: { select: { numero: true } } } },
        pedido: { select: { status: true, comanda: CONTA } },
      },
    }),
    prisma.pdvCredenciadora.findMany({ select: { cnpj: true, nome: true } }),
  ]);
  const porCnpj = new Map(credenciadoras.map((c) => [c.cnpj, c.nome]));
  return linhas.map((p) => ({
    ...p,
    liquido: p.valor.minus(p.trocoValor),
    conta: nomeDaConta(p.pedido.comanda),
    credenciadora: p.maquininha?.credenciadora.nome ?? (p.cnpjCredenciadora ? porCnpj.get(p.cnpjCredenciadora) ?? null : null),
  }));
}
type Pagamento = Awaited<ReturnType<typeof pagamentosDoRecorte>>[number];

/** Forma → credenciadora e bandeira, como o extrato da maquininha vem. Só o que está nas vendas. */
function totais(pagamentos: Pagamento[]) {
  const porForma = new Map<PdvFormaPagamento, Pagamento[]>();
  for (const p of pagamentos) porForma.set(p.forma, [...(porForma.get(p.forma) ?? []), p]);
  const somaDe = (lista: Pagamento[]) => somar(ZERO, ...lista.map((p) => p.liquido));
  return [...porForma]
    .map(([forma, lista]) => {
      const partes = new Map<string, Pagamento[]>();
      for (const p of lista) {
        if (!p.credenciadora && !p.bandeira) continue;
        const rotulo = [p.credenciadora ?? "Sem credenciadora", p.bandeira ?? "sem bandeira"].join(" · ");
        partes.set(rotulo, [...(partes.get(rotulo) ?? []), p]);
      }
      return { forma, soma: somaDe(lista), partes: [...partes].map(([rotulo, doRotulo]) => ({ rotulo, valor: comoTexto(somaDe(doRotulo)) })).sort((a, b) => a.rotulo.localeCompare(b.rotulo, "pt-BR")) };
    })
    .sort((a, b) => b.soma.comparedTo(a.soma))
    .map(({ forma, soma, partes }) => ({ forma, valor: comoTexto(soma), partes }));
}

export type FiltroDePagamentos = FiltroDoPainel & { forma?: PdvFormaPagamento; busca?: string; limite?: number };

/** A busca vale para NSU, autorização e número da mesa ou comanda. */
function filtrar(pagamentos: Pagamento[], { forma, busca }: FiltroDePagamentos) {
  const termo = busca?.trim().toLowerCase();
  return pagamentos.filter((p) => (!forma || p.forma === forma) && (!termo
    || [p.nsu, p.autorizacao].some((v) => v?.toLowerCase().includes(termo))
    || p.conta.toLowerCase().includes(termo)));
}

async function linhas(pagamentos: Pagamento[]) {
  const estornados = pagamentos.filter((p) => p.status === "CANCELADO");
  const estornos = await prisma.pdvAjusteAuditoria.findMany({
    where: { tipo: { in: ["ESTORNO_PAGAMENTO", "CANCELAMENTO_NOTA"] }, pedidoId: { in: [...new Set(estornados.map((p) => p.pedidoId))] } },
    select: { tipo: true, pedidoId: true, usuarioId: true, motivo: true, em: true, detalhe: true },
  });
  const detalheDe = (e: { detalhe: unknown }) => (e.detalhe ?? {}) as { pagamentoId?: string; parte?: number };
  const estornoDe = new Map(estornos.filter((e) => e.tipo === "ESTORNO_PAGAMENTO").map((e) => [detalheDe(e).pagamentoId, e]));
  // Cancelar a nota da conta inteira estorna os pagamentos sem um ajuste para cada um.
  const daNota = new Map(estornos.filter((e) => e.tipo === "CANCELAMENTO_NOTA" && !detalheDe(e).parte).map((e) => [e.pedidoId, e]));
  const nome = await nomesDe([...pagamentos.flatMap((p) => [p.operadorId, p.caixa.responsavelId]), ...estornos.map((e) => e.usuarioId)]);
  return pagamentos.map((p) => {
    const estorno = estornoDe.get(p.id) ?? (p.status === "CANCELADO" ? daNota.get(p.pedidoId) : undefined);
    return {
      id: p.id, em: p.lancadoEm, conta: p.conta, forma: p.forma,
      valor: comoTexto(p.status === "APROVADO" ? p.liquido : p.valor), recebido: comoTexto(p.valor), troco: comoTexto(p.trocoValor),
      bandeira: p.bandeira, credenciadora: p.credenciadora, maquininha: p.maquininha?.nome ?? null, nsu: p.nsu, autorizacao: p.autorizacao,
      semNsu: COM_CARTAO.includes(p.forma) && p.status === "APROVADO" && !p.nsu,
      turno: p.caixa.turno.numero, caixa: p.caixa.pontoCaixa?.nome ?? `Caixa de ${nome(p.caixa.responsavelId)}`, quem: nome(p.operadorId)!,
      estornado: p.status === "CANCELADO",
      estorno: estorno ? { em: estorno.em, quem: nome(estorno.usuarioId)!, motivo: estorno.motivo } : null,
      contaCancelada: p.pedido.status === "CANCELADO",
      emAberto: !["FECHADO", "CANCELADO"].includes(p.pedido.status),
    };
  });
}

const POR_PAGINA = 50;

async function recorteComSigilo(filtro: FiltroDoPainel, autor: Autor) {
  await exigirDetalhe(autor);
  const { topo, recorte } = await periodoDoRelatorio(filtro);
  const caixaAbertoDesde = await caixaAbertoQueEsconde(recorte, autor);
  return { topo, recorte, caixaAbertoDesde };
}

export async function relatorioDePagamentos(filtro: FiltroDePagamentos, autor: Autor) {
  const { topo, recorte, caixaAbertoDesde } = await recorteComSigilo(filtro, autor);
  const comum = { periodo: doPeriodo(recorte), ...topo, valoresOcultos: caixaAbertoDesde !== null, caixaAbertoDesde };
  if (caixaAbertoDesde !== null) return { ...comum, total: null, totais: [], foraDasVendas: null, quantos: 0, estornados: 0, pagamentos: [] };

  const todos = await pagamentosDoRecorte(pedidosDoRecorte(recorte));
  const aprovados = todos.filter((p) => p.status === "APROVADO");
  const nasVendas = aprovados.filter((p) => p.pedido.status === "FECHADO");
  const fora = (lista: Pagamento[]) => ({ quantos: lista.length, valor: comoTexto(somar(ZERO, ...lista.map((p) => p.liquido))) });
  const achados = filtrar(todos, filtro);
  return {
    ...comum,
    total: comoTexto(somar(ZERO, ...nasVendas.map((p) => p.liquido))),
    totais: totais(nasVendas),
    foraDasVendas: {
      contaCancelada: fora(aprovados.filter((p) => p.pedido.status === "CANCELADO")),
      emAberto: fora(aprovados.filter((p) => !["FECHADO", "CANCELADO"].includes(p.pedido.status))),
    },
    quantos: achados.length,
    estornados: achados.filter((p) => p.status === "CANCELADO").length,
    pagamentos: await linhas(achados.slice(0, filtro.limite ?? POR_PAGINA)),
  };
}

/** O arquivo vai no corpo, como texto: assim baixa igual pelo ERP e pelo aparelho da loja. Cada download fica na trilha. */
export async function pagamentosEmCsv(filtro: FiltroDePagamentos, autor: Autor) {
  const { recorte, caixaAbertoDesde } = await recorteComSigilo(filtro, autor);
  if (caixaAbertoDesde !== null) throw new ErroDoPdv(403, "Há caixa aberto neste período: os pagamentos só saem depois que ele for entregue.");
  // Conta antes de carregar: um período longo demais é recusado sem ler tudo.
  const noPeriodo = await prisma.pdvPagamento.count({ where: { pedido: pedidosDoRecorte(recorte) } });
  if (noPeriodo > LIMITE_DO_CSV) throw invalido(`São ${noPeriodo} pagamentos: escolha um período menor (até ${LIMITE_DO_CSV} por arquivo).`);
  const achados = filtrar(await pagamentosDoRecorte(pedidosDoRecorte(recorte)), filtro);
  const lista = await linhas(achados.slice().reverse());
  const cabecalho = ["Dia", "Hora", "Turno", "Caixa", "Quem recebeu", "Conta", "Forma", "Valor", "Troco", "Situação", "Bandeira", "Credenciadora", "Maquininha", "NSU", "Autorização"];
  const dinheiroDaPlanilha = (v: string) => v.replace(".", ",");
  const corpo = lista.map((p) => [
    diaEmSaoPaulo(p.em).split("-").reverse().join("/"), horaEmSaoPaulo(p.em), String(p.turno), p.caixa, p.quem, p.conta, NOME_DA_FORMA[p.forma],
    dinheiroDaPlanilha(p.valor), dinheiroDaPlanilha(p.troco), p.estornado ? "Estornado" : p.contaCancelada ? "Conta cancelada" : p.emAberto ? "Conta em aberto" : "Aprovado",
    p.bandeira, p.credenciadora, p.maquininha, p.nsu, p.autorizacao,
  ].map(celula).join(";"));
  const periodo = `${recorte.de}-a-${recorte.ate}`;
  await registrarNaTrilha(prisma, autor, { acao: "PDV_CSV_PAGAMENTOS", entidade: "PdvPagamento", depois: { de: recorte.de, ate: recorte.ate, linhas: lista.length } });
  // BOM para o Excel abrir os acentos certos.
  return { arquivo: `pagamentos-${periodo}.csv`, conteudo: `﻿${[cabecalho.join(";"), ...corpo].join("\r\n")}\r\n` };
}

export const TIPOS_DE_ACAO = ["ANTES", "PERDA", "CONTA", "DESCONTO", "CORTESIA", "TAXA", "ESTORNO"] as const;
export type TipoDeAcao = (typeof TIPOS_DE_ACAO)[number];
const AJUSTES: PdvAjusteTipo[] = ["CANCELAMENTO_ITEM", "CANCELAMENTO_PEDIDO", "CANCELAMENTO_NOTA", "DESCONTO", "CORTESIA", "REMOCAO_TAXA_SERVICO", "ESTORNO_PAGAMENTO"];

type Detalhe = { parte?: number; status?: string; descricao?: string; quantidade?: string; tipo?: string | null; informado?: string | null; removida?: boolean };

function descrever(tipo: PdvAjusteTipo, d: Detalhe, depois: Dinheiro | null, antes: Dinheiro | null) {
  const item = d.descricao ? `: ${d.descricao} (${Number(d.quantidade).toLocaleString("pt-BR")})` : "";
  const valorAntes = antes ?? ZERO;
  const valorDepois = depois ?? ZERO;
  switch (tipo) {
    case "CANCELAMENTO_ITEM":
      return d.status === "PERDA"
        ? { tipos: ["PERDA"] as TipoDeAcao[], titulo: `Perda${item}`, verbo: "Cancelou", valor: valorAntes }
        : { tipos: ["ANTES"] as TipoDeAcao[], titulo: `Cancelado antes da produção${item}`, verbo: "Cancelou", valor: valorAntes };
    case "CANCELAMENTO_PEDIDO": return { tipos: ["CONTA"] as TipoDeAcao[], titulo: "Conta cancelada sem pagar", verbo: "Cancelou", valor: valorAntes };
    case "CANCELAMENTO_NOTA":
      // Nota de uma parte da conta dividida: a conta não foi cancelada.
      return d.parte
        ? { tipos: [] as TipoDeAcao[], titulo: `Nota cancelada da parte ${d.parte}`, verbo: "Cancelou", valor: valorAntes }
        : { tipos: ["CONTA"] as TipoDeAcao[], titulo: "Conta cancelada depois de paga", verbo: "Cancelou", valor: valorAntes };
    case "DESCONTO": {
      const retirado = valorDepois.isZero();
      const quanto = d.tipo === "PERCENTUAL" && d.informado ? ` de ${Number(d.informado).toLocaleString("pt-BR")}%` : "";
      return { tipos: ["DESCONTO"] as TipoDeAcao[], titulo: retirado ? "Desconto retirado" : `Desconto${quanto}`, verbo: retirado ? "Retirou" : "Aplicou", valor: retirado ? valorAntes : valorDepois };
    }
    case "CORTESIA": {
      const retirada = valorDepois.isZero();
      return { tipos: ["CORTESIA"] as TipoDeAcao[], titulo: `${retirada ? "Cortesia retirada" : "Cortesia"}${item}`, verbo: retirada ? "Retirou" : "Aplicou", valor: retirada ? valorAntes : valorDepois };
    }
    case "REMOCAO_TAXA_SERVICO":
      return d.removida === false
        ? { tipos: ["TAXA"] as TipoDeAcao[], titulo: "Taxa de serviço devolvida", verbo: "Devolveu", valor: valorDepois }
        : { tipos: ["TAXA"] as TipoDeAcao[], titulo: "Taxa de serviço removida", verbo: "Removeu", valor: valorAntes };
    default: return { tipos: ["ESTORNO"] as TipoDeAcao[], titulo: "Pagamento estornado", verbo: "Estornou", valor: valorAntes };
  }
}

/** Cancelamento de item e cortesia seguem o item, que muda de conta na junção e na transferência. */
export function ajustesDoRecorte(where: Prisma.PdvPedidoWhereInput): Prisma.PdvAjusteAuditoriaWhereInput {
  const doItem: PdvAjusteTipo[] = ["CANCELAMENTO_ITEM", "CORTESIA"];
  return { OR: [{ tipo: { in: doItem }, item: { pedido: where } }, { tipo: { notIn: doItem }, pedido: where }] };
}

/** Ações que mostram quanto entrou: com caixa aberto, ficam sem valor. A nota de uma parte não tem tipo e a parte segue paga. */
export const revelaVenda = (tipos: TipoDeAcao[]) => tipos.length === 0 || tipos.includes("TAXA") || tipos.includes("ESTORNO");

export async function acoesDo(where: Prisma.PdvPedidoWhereInput) {
  const ajustes = await prisma.pdvAjusteAuditoria.findMany({
    where: { tipo: { in: AJUSTES }, AND: [ajustesDoRecorte(where)] },
    orderBy: [{ em: "desc" }, { id: "desc" }],
    select: {
      id: true, tipo: true, em: true, motivo: true, usuarioId: true, supervisorId: true, valorAntes: true, valorDepois: true, detalhe: true,
      pedidoId: true, itemId: true, pedido: { select: { comanda: CONTA } },
    },
  });
  // Cancelar a conta inteira também cancela os itens dela: a ação aparece em "Perda" ou "Antes da produção" além de "Conta cancelada".
  const contas = ajustes.filter((a) => a.tipo === "CANCELAMENTO_PEDIDO").map((a) => a.pedidoId!);
  const [cancelados, preContas] = await Promise.all([
    prisma.pdvItemPedido.findMany({ where: { pedidoId: { in: contas }, status: { in: ["PERDA", "CANCELADO"] } }, select: { id: true, pedidoId: true, status: true } }),
    prisma.pdvEvento.groupBy({ by: ["pedidoId"], where: { tipo: "PRE_CONTA", pedidoId: { in: [...new Set(ajustes.map((a) => a.pedidoId!))] } }, _min: { em: true } }),
  ]);
  const avulsos = new Set(ajustes.filter((a) => a.tipo === "CANCELAMENTO_ITEM").map((a) => a.itemId));
  const daConta = (status: string) => new Set(cancelados.filter((i) => i.status === status && !avulsos.has(i.id)).map((i) => i.pedidoId));
  const comPerda = daConta("PERDA");
  const semProducao = daConta("CANCELADO");
  const preContaDe = new Map(preContas.map((p) => [p.pedidoId, p._min.em!]));
  return ajustes.map((a) => {
    const base = descrever(a.tipo, (a.detalhe ?? {}) as Detalhe, a.valorDepois, a.valorAntes);
    const tipos: TipoDeAcao[] = [...base.tipos];
    if (a.tipo === "CANCELAMENTO_PEDIDO" && comPerda.has(a.pedidoId!)) tipos.push("PERDA");
    if (a.tipo === "CANCELAMENTO_PEDIDO" && semProducao.has(a.pedidoId!)) tipos.push("ANTES");
    const impressa = preContaDe.get(a.pedidoId!);
    return {
      id: a.id, em: a.em, conta: nomeDaConta(a.pedido!.comanda), titulo: base.titulo, tipos, valor: base.valor, verbo: base.verbo,
      quemId: a.usuarioId, supervisorId: a.supervisorId, motivo: a.motivo,
      depoisDaPreConta: tipos.some((t) => t === "ANTES" || t === "PERDA" || t === "CONTA") && impressa !== undefined && impressa < a.em,
    };
  });
}

export type FiltroDeCancelamentos = FiltroDoPainel & { acao?: TipoDeAcao; limite?: number };

/** Os quadros são o estado das contas, os mesmos números de Vendas; a lista é o que cada pessoa fez. */
export async function relatorioDeCancelamentos(filtro: FiltroDeCancelamentos, autor: Autor) {
  await exigirDetalhe(autor);
  const { topo, recorte } = await periodoDoRelatorio(filtro);
  const [numeros, acoes, esconde] = await Promise.all([numerosDo(recorte), acoesDo(pedidosDoRecorte(recorte)), caixaAbertoQueEsconde(recorte, autor)]);
  // Como no painel e na trilha: com caixa aberto, taxa removida e estorno não mostram quanto entrou.
  const revela = (tipos: TipoDeAcao[]) => esconde !== null && revelaVenda(tipos);
  const achadas = filtro.acao ? acoes.filter((a) => a.tipos.includes(filtro.acao!)) : acoes;
  const pagina = achadas.slice(0, filtro.limite ?? POR_PAGINA);
  const nome = await nomesDe(pagina.flatMap((a) => [a.quemId, a.supervisorId]));
  const estornos = acoes.filter((a) => a.tipos.includes("ESTORNO"));
  const { cancelamentos, vendas } = numeros;
  return {
    periodo: doPeriodo(recorte),
    ...topo,
    quadros: {
      acoes: acoes.length,
      antes: { itens: cancelamentos.itens.linhas, valor: comoTexto(cancelamentos.itens.valor) },
      perda: { itens: cancelamentos.perdas.linhas, valor: comoTexto(cancelamentos.perdas.valor) },
      conta: { pagas: cancelamentos.contasPagas.contas, semPagar: cancelamentos.contas - cancelamentos.contasPagas.contas, valor: comoTexto(cancelamentos.contasPagas.valor) },
      desconto: { contas: vendas.descontos.contas, valor: comoTexto(vendas.descontos.valor) },
      cortesia: { itens: vendas.cortesias.itens, valor: comoTexto(vendas.cortesias.valor) },
      taxa: { contas: vendas.taxaRemovida.contas, valor: esconde ? null : comoTexto(vendas.taxaRemovida.valor) },
      estorno: { pagamentos: estornos.length, valor: esconde ? null : comoTexto(somar(ZERO, ...estornos.map((a) => a.valor))) },
    },
    quantas: achadas.length,
    acoes: pagina.map(({ quemId, supervisorId, valor, ...a }) => ({ ...a, valor: revela(a.tipos) ? null : comoTexto(valor), quem: nome(quemId)!, autorizou: nome(supervisorId) })),
  };
}
