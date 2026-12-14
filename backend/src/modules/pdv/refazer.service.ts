// "Cancelar e refazer" (docs/pdv/PLANO_CONTA_FECHADA.md, Entrega 2). Cancelado o cupom, abre uma conta nova igual à
// cancelada, para acertar só o que estava errado. A cancelada não muda; os pagamentos são lançados de novo; e o que já
// foi para a produção continua marcado como enviado, para a cozinha não preparar duas vezes.
import type { Prisma } from "@prisma/client";

import { prisma } from "../../config/database.js";
import { dadosParaReabrir } from "./comanda.service.js";
import { chaveDoEvento, registrarEvento } from "./evento.service.js";
import { conflito, idempotente, naoEncontrado, sessaoEhDoAutor, type Autor } from "./pdv.erros.js";
import { buscarPedido, itensAtivos, pedidoSerializado, recalcular, travarPedido, travarTurnoAberto } from "./pedido.base.js";
import { registrarNaTrilha } from "./trilha.service.js";
import { turnoAberto } from "./turno.service.js";

/** Só o cancelamento do cupom da conta inteira libera o "refazer"; o de uma parte (conta dividida) não. */
export function cancelamentosDaContaInteira<T extends { detalhe: Prisma.JsonValue }>(ajustes: T[]) {
  return ajustes.filter((a) => (a.detalhe as { parte?: number } | null)?.parte === undefined);
}

/** O caixa já entregue não estorna: o dinheiro ficaria contado na conta cancelada e de novo na refeita. */
export function ficouPagamentoSemEstorno(ajustes: Array<{ detalhe: Prisma.JsonValue }>) {
  return ajustes.some((a) => {
    const d = a.detalhe as { naoEstornados?: unknown[] } | null;
    return (d?.naoEstornados?.length ?? 0) > 0;
  });
}

/**
 * As comandas da cozinha passam a apontar para o item novo: cancelar, transferir ou mudar de mesa na conta refeita
 * continua avisando o ambiente certo (e tira o item da comanda que ainda não saiu). O texto da comanda não muda.
 */
async function levarComandasDaProducao(tx: Prisma.TransactionClient, novoPorAntigo: Map<string, string>) {
  const comandas = await tx.pdvImpressao.findMany({
    where: { tipo: "PRODUCAO", itemIds: { hasSome: [...novoPorAntigo.keys()] } }, select: { id: true, texto: true, itemIds: true },
  });
  for (const comanda of comandas) {
    const gravada = JSON.parse(comanda.texto) as { itens: Array<{ id: string }> };
    const novoId = (id: string) => novoPorAntigo.get(id) ?? id;
    await tx.pdvImpressao.update({
      where: { id: comanda.id },
      data: { itemIds: comanda.itemIds.map(novoId), texto: JSON.stringify({ ...gravada, itens: gravada.itens.map((i) => ({ ...i, id: novoId(i.id) })) }) },
    });
  }
}

async function numeroDoCupomCancelado(db: Prisma.TransactionClient, pedidoId: string) {
  const nota = await db.notaFiscal.findFirst({ where: { pedidoId, estado: "CANCELADA", canceladaEm: { not: null } }, orderBy: { canceladaEm: "desc" }, select: { numero: true } });
  return nota?.numero ?? null;
}

export async function refazerConta(pedidoId: string, dados: { clientId: string }, autor: Autor) {
  const sessaoDoAutor = autor.sessao;
  if (!sessaoDoAutor) throw conflito("Entre num terminal antes de atender.");
  const nova = await idempotente(
    async () => {
      const feita = await prisma.pdvPedido.findUnique({ where: { clientId: `${dados.clientId}:p` }, select: { id: true, refeitoDeId: true } });
      if (feita && feita.refeitoDeId !== pedidoId) throw conflito("Este pedido (clientId) já foi usado em outra ação. Recarregue a tela.");
      return feita;
    },
    () => prisma.$transaction(async (tx) => {
      const turno = await turnoAberto(tx);
      if (!turno) throw conflito("Abra o turno do caixa antes de começar a vender.");
      await travarTurnoAberto(tx, turno.id);
      const sessao = await tx.pdvSessao.findUnique({ where: { id: sessaoDoAutor.id } });
      if (!sessao || sessao.fechadaEm || sessao.turnoId !== turno.id) throw conflito("Sua sessão no terminal não está aberta. Entre no terminal de novo.");
      if (!sessaoEhDoAutor(sessao, autor)) throw conflito("Esta sessão é de outro operador.");

      const antiga = await travarPedido(tx, pedidoId);
      const ajustes = cancelamentosDaContaInteira(await tx.pdvAjusteAuditoria.findMany({ where: { pedidoId, tipo: "CANCELAMENTO_NOTA" }, select: { detalhe: true } }));
      if (antiga.status !== "CANCELADO" || ajustes.length === 0) throw conflito("Só se refaz a conta de um cupom cancelado.");
      if (antiga.turnoId !== turno.id) throw conflito("O turno desta conta já foi encerrado: abra uma conta nova pelo mapa.");
      if (ficouPagamentoSemEstorno(ajustes)) {
        throw conflito("O caixa que recebeu esta conta já foi entregue e o pagamento não foi estornado: fale com quem confere o caixa antes de vender de novo.");
      }
      const jaRefeita = await tx.pdvPedido.findUnique({ where: { refeitoDeId: pedidoId }, select: { id: true, clientId: true } });
      // O mesmo pedido repetido enquanto o primeiro gravava: devolve a conta dele.
      if (jaRefeita?.clientId === `${dados.clientId}:p`) return { id: jaRefeita.id, refeitoDeId: pedidoId };
      if (jaRefeita) throw conflito("Esta conta já foi refeita.");

      const original = await tx.pdvComanda.findUniqueOrThrow({ where: { id: antiga.comandaId } });
      const comanda = await tx.pdvComanda.create({
        data: {
          clientId: dados.clientId, mesaId: original.mesaId, cartao: original.cartao, numero: original.numero,
          pessoas: original.pessoas, pessoasInformadas: original.pessoasInformadas, abertaPorId: autor.userId,
          // O cartão ou o número do balcão pode já estar com outro cliente.
          ...(await dadosParaReabrir(tx, original)),
        },
      });
      const criada = await tx.pdvPedido.create({
        data: {
          clientId: `${dados.clientId}:p`, comandaId: comanda.id, sessaoId: sessao.id, turnoId: turno.id, dataOperacional: turno.dataOperacional,
          refeitoDeId: pedidoId, taxaServicoPercentual: antiga.taxaServicoPercentual, taxaServicoRemovida: antiga.taxaServicoRemovida,
          descontoTipo: antiga.descontoTipo, descontoInformado: antiga.descontoInformado, acrescimoValor: antiga.acrescimoValor,
          consumidorDocumento: antiga.consumidorDocumento, consumidorTipo: antiga.consumidorTipo,
        },
      });
      const novoPorAntigo = new Map<string, string>();
      for (const [indice, item] of itensAtivos(antiga.itens).entries()) {
        const copia = await tx.pdvItemPedido.create({
          data: {
            clientId: `${dados.clientId}:i${indice}`, pedidoId: criada.id, produtoId: item.produtoId,
            codigoVendido: item.codigoVendido, descricaoVendida: item.descricaoVendida, categoriaId: item.categoriaId, setor: item.setor,
            unidade: item.unidade, quantidade: item.quantidade, precoUnitario: item.precoUnitario, valorBruto: item.valorBruto,
            observacao: item.observacao, posicao: item.posicao, ficha: item.ficha, cortesia: item.cortesia, enviadoProducaoEm: item.enviadoProducaoEm,
            lancadoPorId: item.lancadoPorId, operadorId: item.operadorId, lancadoEm: item.lancadoEm,
            modificadores: { create: item.modificadores.map((m) => ({ descricao: m.descricao, precoAdicional: m.precoAdicional })) },
          },
        });
        novoPorAntigo.set(item.id, copia.id);
      }
      await levarComandasDaProducao(tx, novoPorAntigo);
      await recalcular(tx, criada.id);

      const cupom = await numeroDoCupomCancelado(tx, pedidoId);
      const mesa = comanda.mesaId ? (await tx.pdvMesa.findUniqueOrThrow({ where: { id: comanda.mesaId } })).numero : null;
      await registrarEvento(tx, autor, {
        chave: chaveDoEvento(dados.clientId), tipo: "CONTA_ABERTA", turnoId: turno.id, comandaId: comanda.id, pedidoId: criada.id,
        depois: { mesa, comanda: comanda.numero, pessoas: comanda.pessoas, refazCupom: cupom },
      });
      await registrarEvento(tx, autor, {
        chave: `${chaveDoEvento(dados.clientId)}:refeita`, tipo: "CONTA_REFEITA", turnoId: antiga.turnoId, comandaId: antiga.comandaId, pedidoId,
        depois: { comanda: comanda.numero, mesa, cartao: comanda.cartao },
      });
      await registrarNaTrilha(tx, autor, {
        acao: "PDV_CONTA_REFEITA", entidade: "PdvPedido", entidadeId: pedidoId, depois: { contaNova: criada.id, cupomCancelado: cupom },
      });
      return { id: criada.id, refeitoDeId: pedidoId };
    }, { timeout: 20_000 }),
  );
  if (!(await buscarPedido(prisma, nova.id))) throw naoEncontrado("Pedido");
  return pedidoSerializado(nova.id);
}
