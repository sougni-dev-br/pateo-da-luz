// Pagamento manual (sem maquininha integrada até a fase final), troco só em dinheiro e estorno antes do fechamento.
import type { PdvFormaPagamento, Prisma } from "@prisma/client";

import { prisma } from "../../config/database.js";
import { arredondar } from "../../shared/dinheiro.js";
import { BANDEIRAS, FORMAS_COM_CARTAO, FORMAS_NA_MAQUININHA } from "../fiscal/bandeiras.js";
import { ajusteJaFeito, registrarAjuste } from "./auditoria.service.js";
import { caixaParaReceber, redistribuirTroco } from "./caixa.service.js";
import { PagamentoInvalido, situacaoDoPagamento } from "./calculo.js";
import { chaveDoEvento, registrarEvento } from "./evento.service.js";
import { conflito, invalido, naoEncontrado, violouUnico, type Autor } from "./pdv.erros.js";
import { pagamentosAprovados, pedidoSerializado, totaisDoPedido, travarPedidoAberto } from "./pedido.base.js";
import { validarSupervisor, type Autorizacao } from "./supervisao.service.js";

export type NovoPagamento = {
  clientId: string; forma: PdvFormaPagamento; valor: string;
  bandeira?: string; autorizacao?: string; nsu?: string; pagadorRotulo?: string;
  bandeiraCodigo?: string; credenciadoraId?: string; maquininhaId?: string; descricaoOutro?: string;
  /** Conta dividida: a parte que este pagamento quita (cada pessoa paga a sua). */
  parteId?: string;
};

/**
 * O que um pagamento (ou estorno) mexe: a conta inteira ou, na conta dividida, uma parte ainda aberta.
 * Parte com nota a caminho ou concluída não aceita pagamento nem estorno.
 */
async function alvoDoPagamento(tx: Prisma.TransactionClient, pedidoId: string, parteId: string | null | undefined) {
  if (!parteId) {
    const pedido = await travarPedidoAberto(tx, pedidoId);
    return { pedido, total: totaisDoPedido(pedido).total, aprovados: pagamentosAprovados(pedido.pagamentos.filter((p) => !p.parteId)), parteId: null };
  }
  const pedido = await travarPedidoAberto(tx, pedidoId, "DIVIDIDA");
  const parte = pedido.partes.find((p) => p.id === parteId);
  if (!parte) throw naoEncontrado("Parte da conta");
  if (parte.status !== "ABERTA") throw conflito(`A parte ${parte.ordem} já foi fechada: não aceita mais pagamento nem estorno.`);
  return { pedido, total: parte.total, aprovados: pagamentosAprovados(pedido.pagamentos.filter((p) => p.parteId === parteId)), parteId };
}

/** Em qual aparelho passou. Sem escolha e com um só em uso, é ele; com mais de um, fica sem. */
async function maquininhaDoPagamento(tx: Prisma.TransactionClient, dados: NovoPagamento) {
  if (!FORMAS_NA_MAQUININHA.has(dados.forma)) return null;
  const emUso = { ativo: true, credenciadora: { ativo: true } };
  const select = { id: true, credenciadora: { select: { cnpj: true } } };
  if (dados.maquininhaId) {
    const escolhida = await tx.pdvMaquininha.findFirst({ where: { ...emUso, id: dados.maquininhaId }, select });
    if (!escolhida) throw invalido("Maquininha não encontrada ou desativada.");
    return escolhida;
  }
  if (dados.credenciadoraId) return null;
  const emOperacao = await tx.pdvMaquininha.findMany({ where: emUso, select, take: 2 });
  return emOperacao.length === 1 ? emOperacao[0] : null;
}

/**
 * Dados do cartão que a NFC-e pede (Fase 2): a bandeira escolhida da lista e o CNPJ da credenciadora, que é a do
 * aparelho usado. Sem aparelho nem escolha vale a padrão; sem nenhuma cadastrada, o pagamento entra assim mesmo
 * (a nota confere depois).
 */
export async function dadosDoCartao(tx: Prisma.TransactionClient, dados: NovoPagamento) {
  const maquininha = await maquininhaDoPagamento(tx, dados);
  const maquininhaId = maquininha?.id ?? null;
  if (!FORMAS_COM_CARTAO.has(dados.forma)) return { maquininhaId, bandeira: dados.bandeira || null, bandeiraCodigo: null, cnpjCredenciadora: null };
  const credenciadora = maquininha?.credenciadora ?? (dados.credenciadoraId
    ? await tx.pdvCredenciadora.findFirst({ where: { id: dados.credenciadoraId, ativo: true }, select: { cnpj: true } })
    : await tx.pdvCredenciadora.findFirst({ where: { padrao: true, ativo: true }, select: { cnpj: true } }));
  if (dados.credenciadoraId && !credenciadora) throw invalido("Credenciadora não encontrada ou desativada.");
  const codigo = dados.bandeiraCodigo ?? null;
  return {
    maquininhaId,
    // Com o código escolhido da lista, o nome vem dele (texto livre divergente não vale).
    bandeira: codigo ? BANDEIRAS[codigo] : dados.bandeira || null,
    bandeiraCodigo: codigo,
    cnpjCredenciadora: credenciadora?.cnpj ?? null,
  };
}

export async function registrarPagamento(pedidoId: string, dados: NovoPagamento, autor: Autor) {
  const existente = await prisma.pdvPagamento.findUnique({ where: { clientId: dados.clientId }, select: { pedidoId: true } });
  if (existente) {
    if (existente.pedidoId !== pedidoId) throw conflito("Este pagamento já foi gravado em outra conta.");
    return pedidoSerializado(pedidoId);
  }
  try {
    await gravarPagamento(pedidoId, dados, autor);
  } catch (erro) {
    // Reenvio simultâneo com o mesmo clientId: o índice único barrou o segundo; responde como sucesso.
    if (violouUnico(erro)) {
      const gravado = await prisma.pdvPagamento.findUnique({ where: { clientId: dados.clientId }, select: { pedidoId: true } });
      if (gravado?.pedidoId === pedidoId) return pedidoSerializado(pedidoId);
    }
    throw erro;
  }
  return pedidoSerializado(pedidoId);
}

async function gravarPagamento(pedidoId: string, dados: NovoPagamento, autor: Autor) {
  await prisma.$transaction(async (tx) => {
    const { pedido, total, aprovados, parteId } = await alvoDoPagamento(tx, pedidoId, dados.parteId);
    try {
      const antes = situacaoDoPagamento(total, aprovados);
      if (antes.restante.isZero()) throw conflito(parteId ? "Esta parte já está paga. Feche a parte." : "A conta já está paga. Feche a conta.");
      situacaoDoPagamento(total, [...aprovados, { forma: dados.forma, valor: dados.valor }]);
    } catch (erro) {
      if (erro instanceof PagamentoInvalido) throw invalido(`${erro.message} Estorne o pagamento a mais antes de continuar.`);
      throw erro;
    }
    // FIXO: o caixa do ponto do terminal; POR_PESSOA: o caixa aberto de quem recebe.
    const caixa = await caixaParaReceber(tx, autor, pedido.turnoId);
    const pagamento = await tx.pdvPagamento.create({
      data: {
        caixaId: caixa.id, clientId: dados.clientId, pedidoId, parteId, forma: dados.forma, valor: arredondar(dados.valor),
        ...(await dadosDoCartao(tx, dados)), descricaoOutro: dados.forma === "OUTRO" ? dados.descricaoOutro || null : null,
        autorizacao: dados.autorizacao || null, nsu: dados.nsu || null,
        pagadorRotulo: dados.pagadorRotulo || null, integrado: false, lancadoPorId: autor.userId, operadorId: autor.userId,
      },
    });
    await redistribuirTroco(tx, { id: pedidoId, total, parteId });
    await registrarEvento(tx, autor, {
      chave: chaveDoEvento(dados.clientId), tipo: "PAGAMENTO", turnoId: pedido.turnoId, caixaId: caixa.id, pedidoId, comandaId: pedido.comandaId, pagamentoId: pagamento.id,
      depois: {
        forma: dados.forma, valor: pagamento.valor.toFixed(2), pagador: dados.pagadorRotulo || null,
        ...(parteId ? { parte: pedido.partes.find((p) => p.id === parteId)?.ordem } : {}),
      },
    });
  });
}

export async function estornarPagamento(pagamentoId: string, dados: { clientId: string; motivo: string; autorizacao: Autorizacao }, autor: Autor) {
  const feito = await ajusteJaFeito(prisma, dados.clientId);
  if (feito?.pedidoId) return pedidoSerializado(feito.pedidoId);
  const pagamento = await prisma.pdvPagamento.findUnique({ where: { id: pagamentoId }, select: { pedidoId: true, parteId: true } });
  if (!pagamento) throw naoEncontrado("Pagamento");
  const supervisorId = await validarSupervisor(dados.autorizacao, autor);
  await prisma.$transaction(async (tx) => {
    const { pedido, total, parteId } = await alvoDoPagamento(tx, pagamento.pedidoId, pagamento.parteId);
    const atual = pedido.pagamentos.find((p) => p.id === pagamentoId);
    if (!atual || atual.status !== "APROVADO") throw conflito("Este pagamento já foi estornado.");
    // Estornar muda o esperado do caixa: só com o caixa ainda aberto (a entrega espera esta transação).
    const linhas = await tx.$queryRaw<Array<{ status: string }>>`SELECT "status"::text FROM "PdvCaixa" WHERE "id" = ${atual.caixaId} FOR SHARE`;
    if (linhas[0]?.status !== "ABERTO") throw conflito("O caixa deste pagamento já foi entregue: o estorno não pode mais ser feito por aqui. Chame o gestor.");
    await tx.pdvPagamento.update({ where: { id: pagamentoId }, data: { status: "CANCELADO", trocoValor: 0 } });
    await redistribuirTroco(tx, { id: pedido.id, total, parteId });
    await registrarAjuste(tx, {
      clientId: dados.clientId, tipo: "ESTORNO_PAGAMENTO", pedidoId: pedido.id, turnoId: pedido.turnoId, motivo: dados.motivo, supervisorId,
      caixaId: atual.caixaId, valorAntes: atual.valor, valorDepois: 0, detalhe: { pagamentoId, forma: atual.forma, caixaId: atual.caixaId, ...(parteId ? { parteId } : {}) },
    }, autor);
  });
  return pedidoSerializado(pagamento.pedidoId);
}
