// O cálculo único dos números do PDV (docs/pdv/PLANO_RELATORIOS.md §2 e §3): painel, resumo do turno e do dia, e os
// relatórios que vierem saem daqui. Lê as tabelas na hora (não há total guardado) e nada é somado na tela.
// Venda é só conta fechada; a conta juntada a outra não é venda, nem conta, nem cancelamento, nem cliente.
import type { PdvFormaPagamento, PdvSetor, PdvUnidade, Prisma } from "@prisma/client";

import { prisma } from "../../../config/database.js";
import { arredondar, dinheiro, percentualDe, somar, ZERO, type Dinheiro } from "../../../shared/dinheiro.js";
import { dataDaColuna, diaDaColuna, horaEmSaoPaulo } from "../../../shared/fuso-sp.js";

export type TipoDeConta = "MESA" | "COMANDA" | "BALCAO";
/** Um turno, ou um período de dias operacionais com os filtros do relatório. */
export type Recorte = { turnoId: string } | { de: string; ate: string; turno?: number; tipo?: TipoDeConta };

const DO_TIPO: Record<TipoDeConta, Prisma.PdvComandaWhereInput> = {
  // A comanda que paga a própria conta é "comanda" mesmo sentada numa mesa: os três tipos não se sobrepõem.
  MESA: { mesaId: { not: null }, cartao: null },
  COMANDA: { cartao: { not: null } },
  BALCAO: { mesaId: null, cartao: null },
};
const EM_ABERTO = ["ABERTO", "AGUARDANDO_NOTA", "DIVIDIDA"] as const;
const ORDEM_DOS_SETORES: Array<PdvSetor | null> = ["BAR", "COZINHA", "OUTROS", null];

export function turnosDoRecorte(recorte: Recorte): Prisma.TurnoCaixaWhereInput {
  if ("turnoId" in recorte) return { id: recorte.turnoId };
  return { dataOperacional: { gte: dataDaColuna(recorte.de), lte: dataDaColuna(recorte.ate) }, ...(recorte.turno ? { numero: recorte.turno } : {}) };
}

export function pedidosDoRecorte(recorte: Recorte): Prisma.PdvPedidoWhereInput {
  if ("turnoId" in recorte) return { turnoId: recorte.turnoId };
  return {
    dataOperacional: { gte: dataDaColuna(recorte.de), lte: dataDaColuna(recorte.ate) },
    ...(recorte.turno ? { turno: { numero: recorte.turno } } : {}),
    ...(recorte.tipo ? { comanda: DO_TIPO[recorte.tipo] } : {}),
  };
}

type Item = { quantidade: Dinheiro; unidade: PdvUnidade; valorBruto: Dinheiro };
export type Soma = { linhas: number; unidades: Dinheiro; valor: Dinheiro };

/** Venda por peso conta como um item: somar quilos com unidades não diz nada. */
const unidadesDe = (item: Item) => (item.unidade === "KG" ? dinheiro(1) : item.quantidade);
const somaDosItens = (itens: Item[]): Soma => ({
  linhas: itens.length,
  unidades: somar(ZERO, ...itens.map(unidadesDe)),
  valor: somar(ZERO, ...itens.map((i) => i.valorBruto)),
});
const valorEContas = (valores: Dinheiro[]) => {
  const comValor = valores.filter((v) => !v.isZero());
  return { valor: somar(ZERO, ...comValor), contas: comValor.length };
};
const dividido = (valor: Dinheiro, por: number) => (por > 0 ? arredondar(valor.div(por)) : null);

async function contasFechadas(where: Prisma.PdvPedidoWhereInput) {
  return prisma.pdvPedido.findMany({
    where: { AND: [where, { status: "FECHADO" }] },
    orderBy: { fechadoEm: "asc" },
    select: {
      comandaId: true, dataOperacional: true, fechadoEm: true, subtotal: true, total: true, descontoValor: true, acrescimoValor: true,
      taxaServicoValor: true, taxaServicoPercentual: true, taxaServicoRemovida: true,
      comanda: { select: { pessoas: true, pessoasInformadas: true } },
      itens: {
        where: { status: "ATIVO" },
        select: { quantidade: true, unidade: true, valorBruto: true, setor: true, cortesia: true, descontoRateado: true, acrescimoRateado: true },
      },
    },
  });
}
type Fechada = Awaited<ReturnType<typeof contasFechadas>>[number];

const cortesiaDa = (p: Fechada) => somar(ZERO, ...p.itens.filter((i) => i.cortesia).map((i) => i.valorBruto));
const liquidoDa = (p: Fechada) => p.subtotal.minus(p.descontoValor).plus(p.acrescimoValor);

function vendas(fechadas: Fechada[]) {
  // O desconto gravado na conta inclui a cortesia; aqui os dois aparecem separados.
  const cortesias = fechadas.flatMap((p) => p.itens.filter((i) => i.cortesia));
  const semTaxa = fechadas.filter((p) => p.taxaServicoRemovida);
  return {
    bruto: somar(ZERO, ...fechadas.map((p) => p.subtotal)),
    descontos: valorEContas(fechadas.map((p) => p.descontoValor.minus(cortesiaDa(p)))),
    cortesias: { valor: somar(ZERO, ...cortesias.map((i) => i.valorBruto)), itens: cortesias.length },
    acrescimos: valorEContas(fechadas.map((p) => p.acrescimoValor)),
    liquido: somar(ZERO, ...fechadas.map(liquidoDa)),
    taxaServico: somar(ZERO, ...fechadas.map((p) => p.taxaServicoValor)),
    taxaRemovida: {
      valor: somar(ZERO, ...semTaxa.map((p) => percentualDe(p.subtotal.minus(cortesiaDa(p)), p.taxaServicoPercentual))),
      contas: semTaxa.length,
    },
    total: somar(ZERO, ...fechadas.map((p) => p.total)),
  };
}

/** Uma comanda conta os clientes uma vez, ainda que tenha mais de um pedido fechado. */
function clientes(fechadas: Fechada[]) {
  const porComanda = new Map<string, { pessoas: number; informadas: boolean; liquido: Dinheiro }>();
  for (const p of fechadas) {
    const atual = porComanda.get(p.comandaId);
    porComanda.set(p.comandaId, {
      pessoas: p.comanda.pessoas, informadas: p.comanda.pessoasInformadas,
      liquido: somar(atual?.liquido ?? ZERO, liquidoDa(p)),
    });
  }
  const comandas = [...porComanda.values()];
  const informadas = comandas.filter((c) => c.informadas);
  const pessoasInformadas = informadas.reduce((n, c) => n + c.pessoas, 0);
  return {
    clientes: comandas.reduce((n, c) => n + c.pessoas, 0),
    clientesInformados: { contas: informadas.length, pessoas: pessoasInformadas },
    ticketCliente: dividido(somar(ZERO, ...informadas.map((c) => c.liquido)), pessoasInformadas),
  };
}

function setores(fechadas: Fechada[]) {
  const porSetor = new Map<PdvSetor | null, { unidades: Dinheiro; valor: Dinheiro }>();
  for (const item of fechadas.flatMap((p) => p.itens)) {
    const atual = porSetor.get(item.setor) ?? { unidades: ZERO, valor: ZERO };
    porSetor.set(item.setor, {
      unidades: somar(atual.unidades, unidadesDe(item)),
      valor: somar(atual.valor, item.valorBruto.minus(item.descontoRateado).plus(item.acrescimoRateado)),
    });
  }
  return ORDEM_DOS_SETORES.filter((s) => porSetor.has(s)).map((setor) => ({ setor, ...porSetor.get(setor)! }));
}

type Ponto = { liquido: Dinheiro; contas: number; clientes: number };

/** Agrupa as contas fechadas. Clientes são os informados (como no cartão), no primeiro grupo em que a comanda aparece. */
function agrupar<C>(fechadas: Fechada[], chaveDe: (p: Fechada) => C) {
  const grupos = new Map<C, Ponto>();
  const contadas = new Set<string>();
  for (const p of fechadas) {
    const chave = chaveDe(p);
    const atual = grupos.get(chave) ?? { liquido: ZERO, contas: 0, clientes: 0 };
    grupos.set(chave, {
      liquido: somar(atual.liquido, liquidoDa(p)),
      contas: atual.contas + 1,
      clientes: atual.clientes + (contadas.has(p.comandaId) || !p.comanda.pessoasInformadas ? 0 : p.comanda.pessoas),
    });
    contadas.add(p.comandaId);
  }
  return grupos;
}

/** A madrugada vem depois da noite: o dia operacional começa de manhã. */
const ordemDaHora = (hora: number) => (hora + 19) % 24;

function series(fechadas: Fechada[]) {
  const dias = [...agrupar(fechadas, (p) => diaDaColuna(p.dataOperacional))].map(([dia, ponto]) => ({ dia, ...ponto })).sort((a, b) => a.dia.localeCompare(b.dia));
  const semanaDe = (dia: string) => new Date(`${dia}T12:00:00Z`).getUTCDay();
  const porDiaDaSemana = [...agrupar(fechadas, (p) => semanaDe(diaDaColuna(p.dataOperacional)))]
    .map(([semana, ponto]) => ({ semana, dias: dias.filter((d) => semanaDe(d.dia) === semana).length, ...ponto }))
    .sort((a, b) => ((a.semana + 6) % 7) - ((b.semana + 6) % 7));
  // A hora é a de São Paulo em que a conta fechou.
  const porHora = [...agrupar(fechadas, (p) => Number(horaEmSaoPaulo(p.fechadoEm!).slice(0, 2)))]
    .map(([hora, ponto]) => ({ hora, ...ponto }))
    .sort((a, b) => ordemDaHora(a.hora) - ordemDaHora(b.hora));
  return { porDia: dias, porDiaDaSemana, porHora };
}

async function formas(where: Prisma.PdvPedidoWhereInput) {
  const linhas = await prisma.pdvPagamento.groupBy({
    by: ["forma"], where: { status: "APROVADO", pedido: { AND: [where, { status: "FECHADO" }] } }, _sum: { valor: true, trocoValor: true },
  });
  // Dinheiro sai líquido do troco: é o que ficou na gaveta.
  return linhas
    .map((l): { forma: PdvFormaPagamento; recebido: Dinheiro; troco: Dinheiro; valor: Dinheiro } => {
      const recebido = l._sum.valor ?? ZERO;
      const troco = l._sum.trocoValor ?? ZERO;
      return { forma: l.forma, recebido, troco, valor: recebido.minus(troco) };
    })
    .sort((a, b) => b.valor.comparedTo(a.valor));
}

async function cancelamentos(where: Prisma.PdvPedidoWhereInput) {
  const item = { quantidade: true, unidade: true, valorBruto: true } as const;
  const [retirados, canceladas, pagas] = await Promise.all([
    prisma.pdvItemPedido.findMany({ where: { status: { in: ["CANCELADO", "PERDA"] }, pedido: where }, select: { ...item, status: true } }),
    prisma.pdvPedido.count({ where: { AND: [where, { status: "CANCELADO", comanda: { juntadaEmId: null } }] } }),
    // Conta cancelada depois de paga (NFC-e): os itens continuam ativos, então só aparecem por aqui.
    prisma.pdvPedido.findMany({
      where: { AND: [where, { status: "CANCELADO", ajustes: { some: { tipo: "CANCELAMENTO_NOTA" } } }] },
      select: { itens: { where: { status: "ATIVO" }, select: item } },
    }),
  ]);
  const itens = somaDosItens(retirados.filter((i) => i.status === "CANCELADO"));
  const perdas = somaDosItens(retirados.filter((i) => i.status === "PERDA"));
  const contasPagas = { contas: pagas.length, ...somaDosItens(pagas.flatMap((p) => p.itens)) };
  return { itens, perdas, contasPagas, valor: somar(itens.valor, perdas.valor, contasPagas.valor), contas: canceladas };
}

export async function numerosDo(recorte: Recorte) {
  const where = pedidosDoRecorte(recorte);
  const [fechadas, porForma, cancelados, abertas] = await Promise.all([
    contasFechadas(where),
    formas(where),
    cancelamentos(where),
    prisma.pdvPedido.findMany({ where: { AND: [where, { status: { in: [...EM_ABERTO] } }] }, select: { total: true, comanda: { select: { status: true, abertaEm: true } } } }),
  ]);
  const totais = vendas(fechadas);
  return {
    vendas: totais,
    contas: fechadas.length,
    ticketConta: dividido(totais.liquido, fechadas.length),
    ...clientes(fechadas),
    cancelamentos: cancelados,
    formas: porForma,
    setores: setores(fechadas),
    series: series(fechadas),
    emAberto: {
      contas: abertas.length,
      valor: somar(ZERO, ...abertas.map((p) => p.total)),
      contaPedida: abertas.filter((p) => p.comanda.status === "CONTA_PEDIDA").length,
      abertaDesde: abertas.reduce<Date | null>((antiga, p) => (antiga && antiga <= p.comanda.abertaEm ? antiga : p.comanda.abertaEm), null),
    },
  };
}
export type Numeros = Awaited<ReturnType<typeof numerosDo>>;
