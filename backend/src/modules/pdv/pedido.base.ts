// Peças comuns dos serviços que mexem num pedido: trava a linha, confere o estado e recalcula os totais.
import type { Prisma } from "@prisma/client";

import { prisma } from "../../config/database.js";
import { comoTexto, somar } from "../../shared/dinheiro.js";
import { calcularTotais, situacaoDoPagamento, type DescontoInformado } from "./calculo.js";
import { conflito, naoEncontrado } from "./pdv.erros.js";

export type Tx = Prisma.TransactionClient;

const incluirPedido = {
  itens: { orderBy: { lancadoEm: "asc" }, include: { modificadores: true } },
  pagamentos: { orderBy: { lancadoEm: "asc" } },
  comanda: { include: { mesa: true } },
  turno: { select: { id: true, status: true, numero: true } },
  // Conta refeita: o número do cupom cancelado que ela substitui.
  refeitoDe: { select: { notas: { where: { canceladaEm: { not: null } }, orderBy: { canceladaEm: "desc" }, take: 1, select: { numero: true } } } },
  // Comandas de produção que não saíram (a tela avisa e oferece "Reimprimir").
  impressoes: {
    where: { status: { notIn: ["IMPRESSA", "DESCARTADA"] } }, orderBy: { createdAt: "asc" },
    select: { id: true, tipo: true, status: true, ultimoErro: true, tentativas: true, createdAt: true, ambiente: { select: { nome: true } } },
  },
  // A nota mais recente: a viva, ou a última recusada (a tela mostra o motivo e oferece "Reenviar").
  notas: {
    where: { parteId: null }, orderBy: { createdAt: "desc" }, take: 1,
    select: { id: true, estado: true, modelo: true, serie: true, numero: true, chave: true, ambiente: true, cStat: true, xMotivo: true, protocolo: true, autorizadaEm: true, tentativas: true },
  },
  // Conta dividida: as partes em vigor (as substituídas por uma nova divisão ficam só na trilha).
  partes: {
    where: { status: { not: "SUBSTITUIDA" } }, orderBy: { ordem: "asc" },
    include: {
      itens: { select: { itemId: true, valorBruto: true, quantidadeFiscal: true } },
      notas: {
        orderBy: { createdAt: "desc" }, take: 1,
        select: { id: true, estado: true, modelo: true, serie: true, numero: true, chave: true, ambiente: true, cStat: true, xMotivo: true, protocolo: true, autorizadaEm: true, tentativas: true },
      },
    },
  },
} satisfies Prisma.PdvPedidoInclude;

export type PedidoCompleto = Prisma.PdvPedidoGetPayload<{ include: typeof incluirPedido }>;

export const buscarPedido = (db: Tx | typeof prisma, pedidoId: string) =>
  db.pdvPedido.findUnique({ where: { id: pedidoId }, include: incluirPedido });

/** Trava o pedido até o fim da transação: duas escritas no mesmo pedido nunca se cruzam. */
export async function travarPedido(tx: Tx, pedidoId: string): Promise<PedidoCompleto> {
  await tx.$queryRaw`SELECT "id" FROM "PdvPedido" WHERE "id" = ${pedidoId} FOR UPDATE`;
  const pedido = await buscarPedido(tx, pedidoId);
  if (!pedido) throw naoEncontrado("Pedido");
  return pedido;
}

/**
 * Trava o turno em modo compartilhado: várias vendas seguem em paralelo, mas o fechamento do turno
 * (FOR UPDATE) espera todas terminarem, e nenhuma começa depois dele. Ordem de travas: turno → pedido.
 */
export async function travarTurnoAberto(tx: Tx, turnoId: string) {
  const linhas = await tx.$queryRaw<Array<{ status: string }>>`SELECT "status" FROM "TurnoCaixa" WHERE "id" = ${turnoId} FOR SHARE`;
  if (linhas[0]?.status !== "ABERTO") throw conflito("As vendas do turno desta conta já foram encerradas.");
}

const MENSAGEM_DO_STATUS: Record<string, string> = {
  FECHADO: "Esta conta já foi fechada.",
  CANCELADO: "Esta conta foi cancelada.",
  AGUARDANDO_NOTA: "Esta conta já foi paga e espera a nota fiscal: não aceita mudanças.",
  DIVIDIDA: "Esta conta está dividida: receba e feche por parte, ou desfaça a divisão antes de mudar a conta.",
  ABERTO: "Esta conta ainda não foi dividida.",
};

/** Pedido que ainda aceita mudança: aberto (ou, para receber por parte, dividido) e com o turno aberto. */
export async function travarPedidoAberto(tx: Tx, pedidoId: string, status: "ABERTO" | "DIVIDIDA" = "ABERTO") {
  const turno = await tx.pdvPedido.findUnique({ where: { id: pedidoId }, select: { turnoId: true } });
  if (!turno) throw naoEncontrado("Pedido");
  await travarTurnoAberto(tx, turno.turnoId);
  const pedido = await travarPedido(tx, pedidoId);
  if (pedido.status !== status) throw conflito(MENSAGEM_DO_STATUS[pedido.status] ?? "Esta conta não aceita mais mudanças.");
  if (pedido.turno.status !== "ABERTO") throw conflito("As vendas do turno desta conta já foram encerradas.");
  return pedido;
}

export const itensAtivos = <T extends { status: string }>(itens: T[]) => itens.filter((i) => i.status === "ATIVO");

export const descontoDoPedido = (pedido: Pick<PedidoCompleto, "descontoTipo" | "descontoInformado">): DescontoInformado =>
  pedido.descontoTipo && pedido.descontoInformado ? { tipo: pedido.descontoTipo, valor: pedido.descontoInformado } : null;

export function totaisDoPedido(pedido: PedidoCompleto) {
  const ativos = itensAtivos(pedido.itens);
  return calcularTotais({
    valoresBrutos: ativos.map((i) => i.valorBruto),
    cortesia: somar(...ativos.filter((i) => i.cortesia).map((i) => i.valorBruto)),
    taxaServicoPercentual: pedido.taxaServicoPercentual,
    taxaServicoRemovida: pedido.taxaServicoRemovida,
    desconto: descontoDoPedido(pedido),
    acrescimo: pedido.acrescimoValor,
  });
}

/** Último desconto aprovado desta conta; a refeita que não ganhou desconto novo herda o teto da conta que refaz. */
async function descontoAprovado(tx: Tx, pedidoId: string): Promise<{ valorDepois: Prisma.Decimal | null } | null> {
  const aprovado = await tx.pdvAjusteAuditoria.findFirst({ where: { pedidoId, tipo: "DESCONTO" }, orderBy: { em: "desc" }, select: { valorDepois: true } });
  if (aprovado) return aprovado;
  const { refeitoDeId } = await tx.pdvPedido.findUniqueOrThrow({ where: { id: pedidoId }, select: { refeitoDeId: true } });
  return refeitoDeId ? descontoAprovado(tx, refeitoDeId) : null;
}

/**
 * Regrava subtotal, taxa, desconto e total a partir dos itens ativos.
 * O desconto nunca passa do valor aprovado quando foi dado (último ajuste DESCONTO): um percentual
 * aprovado sobre R$ 18 não vira R$ 259 porque a conta cresceu. Se passaria, vira valor fixo no teto.
 */
export async function recalcular(tx: Tx, pedidoId: string, opcoes: { descontoRecemAprovado?: boolean } = {}) {
  let pedido = await buscarPedido(tx, pedidoId);
  if (!pedido) throw naoEncontrado("Pedido");
  let t = totaisDoPedido(pedido);
  if (pedido.descontoTipo && !opcoes.descontoRecemAprovado) {
    const aprovado = await descontoAprovado(tx, pedidoId);
    const teto = aprovado?.valorDepois ?? null;
    // O teto é do desconto informado: a cortesia tem autorização própria.
    if (teto !== null && t.desconto.minus(t.cortesia).gt(teto)) {
      await tx.pdvPedido.update({ where: { id: pedidoId }, data: { descontoTipo: "VALOR", descontoInformado: teto } });
      pedido = { ...pedido, descontoTipo: "VALOR", descontoInformado: teto };
      t = totaisDoPedido(pedido);
    }
  }
  return tx.pdvPedido.update({
    where: { id: pedidoId },
    data: { subtotal: t.subtotal, taxaServicoValor: t.taxaServico, descontoValor: t.desconto, total: t.total },
  });
}

export const pagamentosAprovados = <T extends { status: string }>(pagamentos: T[]) => pagamentos.filter((p) => p.status === "APROVADO");

/** O que foi pago e o que falta de um total; pagamento acima do total em cartão mostra o pago e pede estorno. */
function situacaoDe(total: Prisma.Decimal, aprovados: Array<{ forma: string; valor: Prisma.Decimal }>) {
  try {
    const s = situacaoDoPagamento(total, aprovados);
    return { pago: comoTexto(s.pago), restante: comoTexto(s.restante), troco: comoTexto(s.troco) };
  } catch {
    return { pago: comoTexto(somar(...aprovados.map((p) => p.valor))), restante: "0.00", troco: "0.00" };
  }
}

// CPF/CNPJ nunca sai inteiro da API: só os dois últimos dígitos. O documento completo fica no banco para a NFC-e.
const mascarado = (documento: string | null) => (documento ? documento.slice(-2) : null);

function serializarPartes(pedido: PedidoCompleto) {
  if (pedido.partes.length === 0) return null;
  const partes = pedido.partes.map((parte) => {
    const aprovados = pagamentosAprovados(pedido.pagamentos.filter((p) => p.parteId === parte.id));
    return {
      id: parte.id, ordem: parte.ordem, status: parte.status, total: comoTexto(parte.total), taxaServico: comoTexto(parte.taxaServico),
      situacao: situacaoDe(parte.total, aprovados), trocoValor: comoTexto(parte.trocoValor),
      consumidorFinal: mascarado(parte.consumidorDocumento), consumidorTipo: parte.consumidorTipo, concluidaEm: parte.concluidaEm,
      itens: parte.itens.map((i) => ({ itemId: i.itemId, valorBruto: comoTexto(i.valorBruto), quantidade: i.quantidadeFiscal.toString() })),
      nota: parte.notas[0] ?? null,
    };
  });
  return { pessoas: partes.length, concluidas: partes.filter((p) => p.status === "CONCLUIDA").length, partes };
}

/** Visão do pedido para a tela, com valores em texto ("12.50"). */
export function serializarPedido(pedido: PedidoCompleto) {
  const t = totaisDoPedido(pedido);
  const aprovados = pagamentosAprovados(pedido.pagamentos);
  // Item cancelado depois de pago em cartão pode deixar o cartão acima do total: a tela mostra o pago e pede estorno.
  const situacao = situacaoDe(t.total, aprovados);
  return {
    id: pedido.id,
    status: pedido.status,
    comanda: { id: pedido.comanda.id, numero: pedido.comanda.numero, cartao: pedido.comanda.cartao, status: pedido.comanda.status, pessoas: pedido.comanda.pessoas, pessoasInformadas: pedido.comanda.pessoasInformadas, mesa: pedido.comanda.mesa && { id: pedido.comanda.mesa.id, numero: pedido.comanda.mesa.numero, nome: pedido.comanda.mesa.nome } },
    turno: { id: pedido.turno.id, numero: pedido.turno.numero },
    refazDe: pedido.refeitoDeId ? { cupom: pedido.refeitoDe?.notas[0]?.numero ?? null } : null,
    itens: pedido.itens.map((i) => ({
      id: i.id, produtoId: i.produtoId, codigo: i.codigoVendido, descricao: i.descricaoVendida, unidade: i.unidade,
      quantidade: i.quantidade.toString(), precoUnitario: comoTexto(i.precoUnitario), valorBruto: comoTexto(i.valorBruto),
      observacao: i.observacao, posicao: i.posicao, ficha: i.ficha, status: i.status, cortesia: i.cortesia, enviadoProducaoEm: i.enviadoProducaoEm, lancadoEm: i.lancadoEm,
      modificadores: i.modificadores.map((m) => ({ descricao: m.descricao, precoAdicional: comoTexto(m.precoAdicional) })),
    })),
    pagamentos: pedido.pagamentos.map((p) => ({
      id: p.id, forma: p.forma, valor: comoTexto(p.valor), status: p.status, pagadorRotulo: p.pagadorRotulo, bandeira: p.bandeira, lancadoEm: p.lancadoEm, parteId: p.parteId,
    })),
    taxaServicoPercentual: comoTexto(pedido.taxaServicoPercentual),
    taxaServicoRemovida: pedido.taxaServicoRemovida,
    descontoTipo: pedido.descontoTipo,
    descontoInformado: pedido.descontoInformado && comoTexto(pedido.descontoInformado),
    consumidorFinal: mascarado(pedido.consumidorDocumento),
    consumidorTipo: pedido.consumidorTipo,
    totais: { subtotal: comoTexto(t.subtotal), taxaServico: comoTexto(t.taxaServico), desconto: comoTexto(t.desconto), cortesia: comoTexto(t.cortesia), acrescimo: comoTexto(t.acrescimo), total: comoTexto(t.total) },
    situacao,
    trocoValor: comoTexto(pedido.trocoValor),
    fechadoEm: pedido.fechadoEm,
    nota: pedido.notas[0] ?? null,
    divisao: serializarPartes(pedido),
    impressoesPendentes: pedido.impressoes.map((i) => ({
      id: i.id, tipo: i.tipo, status: i.status, ultimoErro: i.ultimoErro, tentativas: i.tentativas, criadaEm: i.createdAt, ambiente: i.ambiente.nome,
    })),
  };
}

export async function pedidoSerializado(pedidoId: string) {
  const pedido = await buscarPedido(prisma, pedidoId);
  if (!pedido) throw naoEncontrado("Pedido");
  return serializarPedido(pedido);
}
