// Correção do pagamento de conta já fechada (docs/pdv/PLANO_CONTA_FECHADA.md, entrega 1): forma, maquininha, NSU e
// autorização. O total não muda e nada é apagado: o pagamento antigo fica estornado e outro entra no mesmo caixa.
// A NFC-e já emitida continua como foi enviada.
import { randomUUID } from "node:crypto";

import type { PdvFormaPagamento, Prisma } from "@prisma/client";

import { prisma } from "../../config/database.js";
import { arredondar, comoTexto } from "../../shared/dinheiro.js";
import { FORMAS_COM_CARTAO, FORMAS_NA_MAQUININHA } from "../fiscal/bandeiras.js";
import { ajusteJaFeito, registrarAjuste } from "./auditoria.service.js";
import { listarMotivos, resolverMotivo } from "./motivos.service.js";
import { dadosDoCartao } from "./pagamento.service.js";
import { conflito, invalido, naoEncontrado, type Autor } from "./pdv.erros.js";
import { auditar } from "./trilha.service.js";
import { validarSupervisor, type Autorizacao } from "./supervisao.service.js";
import { turnoAberto } from "./turno.service.js";

export type Correcao = {
  clientId: string; forma: PdvFormaPagamento; bandeiraCodigo?: string; credenciadoraId?: string; maquininhaId?: string;
  descricaoOutro?: string; codigoAutorizacao?: string; nsu?: string; motivo?: string; motivoId?: string; autorizacao: Autorizacao;
};

/** Conta fechada, ou parte dela já concluída na conta dividida: antes disso quem resolve é o estorno. */
const DE_CONTA_FECHADA = { OR: [{ pedido: { status: "FECHADO" as const } }, { parte: { status: "CONCLUIDA" as const } }] };

const COMANDA = { select: { numero: true, cartao: true, mesa: { select: { numero: true } } } };

/**
 * As contas fechadas do turno aberto, sem forma nem valor de cada pagamento: a lista inteira daria para somar o dinheiro
 * da gaveta antes da entrega, que é às cegas. Os pagamentos aparecem uma conta por vez, com o registro de quem olhou.
 */
export async function contasParaCorrigir() {
  const turno = await turnoAberto();
  if (!turno) return { contas: [], maquininhas: [], motivos: [] };
  const [contas, maquininhas, motivos] = await Promise.all([
    prisma.pdvPedido.findMany({
      where: { turnoId: turno.id, pagamentos: { some: { status: "APROVADO", ...DE_CONTA_FECHADA } } },
      orderBy: [{ fechadoEm: { sort: "desc", nulls: "first" } }],
      select: { id: true, total: true, fechadoEm: true, comanda: COMANDA },
    }),
    prisma.pdvMaquininha.findMany({ where: { ativo: true, credenciadora: { ativo: true } }, orderBy: { nome: "asc" }, select: { id: true, nome: true } }),
    listarMotivos(true),
  ]);
  return {
    contas: contas.map((c) => ({
      pedidoId: c.id, total: comoTexto(c.total), fechadaEm: c.fechadoEm,
      mesa: c.comanda.mesa?.numero ?? null, comanda: c.comanda.numero, cartao: c.comanda.cartao,
    })),
    maquininhas,
    motivos: motivos.filter((m) => m.tipo === "CORRECAO_PAGAMENTO"),
  };
}

export async function pagamentosDaConta(pedidoId: string, autor: Autor) {
  const turno = await turnoAberto();
  const pagamentos = turno ? await prisma.pdvPagamento.findMany({
    where: { pedidoId, status: "APROVADO", pedido: { turnoId: turno.id }, ...DE_CONTA_FECHADA },
    orderBy: { lancadoEm: "asc" },
    select: {
      id: true, forma: true, valor: true, trocoValor: true, nsu: true, autorizacao: true, bandeiraCodigo: true, descricaoOutro: true,
      maquininha: { select: { id: true, nome: true } }, lancadoEm: true, caixa: { select: { status: true } }, parte: { select: { ordem: true } },
    },
  }) : [];
  if (pagamentos.length === 0) throw naoEncontrado("Conta fechada neste turno");
  await auditar(autor, { acao: "PDV_PAGAMENTOS_CONSULTADOS", entidade: "PdvPedido", entidadeId: pedidoId });
  return {
    pagamentos: pagamentos.map((p) => ({
      id: p.id, forma: p.forma, valor: comoTexto(arredondar(p.valor.minus(p.trocoValor))), nsu: p.nsu, autorizacao: p.autorizacao,
      bandeiraCodigo: p.bandeiraCodigo, descricaoOutro: p.descricaoOutro, maquininhaId: p.maquininha?.id ?? null,
      maquininha: p.maquininha?.nome ?? null, lancadoEm: p.lancadoEm, caixaAberto: p.caixa.status === "ABERTO", parte: p.parte?.ordem ?? null,
    })),
  };
}

/** Reenvio: só vale se o ajuste gravado com este clientId for esta mesma correção. */
async function correcaoJaFeita(db: Prisma.TransactionClient, clientId: string, pagamentoId: string) {
  const feito = await ajusteJaFeito(db, clientId);
  if (!feito) return null;
  const detalhe = feito.detalhe as { aplicada?: boolean; pagamentoId?: string } | null;
  if (feito.tipo !== "CORRECAO_PAGAMENTO" || detalhe?.pagamentoId !== pagamentoId) throw conflito("Este pedido já foi usado em outra ação. Feche e tente de novo.");
  return { aplicada: detalhe.aplicada !== false };
}

export async function corrigirPagamento(pagamentoId: string, dados: Correcao, autor: Autor) {
  const repetido = await correcaoJaFeita(prisma, dados.clientId, pagamentoId);
  if (repetido) return repetido;
  const alvo = await prisma.pdvPagamento.findUnique({ where: { id: pagamentoId }, select: { pedidoId: true } });
  if (!alvo) throw naoEncontrado("Pagamento");
  const supervisorId = await validarSupervisor(dados.autorizacao, autor);
  const { motivo, motivoId } = await resolverMotivo("CORRECAO_PAGAMENTO", dados);

  return prisma.$transaction(async (tx) => {
    // Pedido antes do caixa, como no estorno: a entrega do caixa espera esta transação.
    await tx.$queryRaw`SELECT "id" FROM "PdvPedido" WHERE "id" = ${alvo.pedidoId} FOR UPDATE`;
    // De novo já com a conta travada: duas chegadas do mesmo envio respondem igual.
    const jaFeito = await correcaoJaFeita(tx, dados.clientId, pagamentoId);
    if (jaFeito) return jaFeito;
    const antigo = await tx.pdvPagamento.findUniqueOrThrow({
      where: { id: pagamentoId }, include: { pedido: { select: { status: true, turnoId: true } }, parte: { select: { status: true } } },
    });
    if (antigo.status !== "APROVADO") throw conflito("Este pagamento já foi corrigido ou estornado. Atualize a lista.");
    if (antigo.pedido.status !== "FECHADO" && antigo.parte?.status !== "CONCLUIDA") {
      throw conflito("A conta ainda não está fechada: use o estorno na própria conta.");
    }

    const novo = {
      forma: dados.forma, valor: "0", bandeiraCodigo: dados.bandeiraCodigo, credenciadoraId: dados.credenciadoraId,
      maquininhaId: dados.maquininhaId, clientId: randomUUID(),
    };
    const naMaquininha = FORMAS_NA_MAQUININHA.has(dados.forma);
    const escolhido = await dadosDoCartao(tx, novo);
    // Sem trocar de aparelho, o registrado fica: o único em uso hoje não toma o lugar de um desativado (ou de nenhum).
    const mesmoAparelho = naMaquininha && FORMAS_NA_MAQUININHA.has(antigo.forma) && (!dados.maquininhaId || dados.maquininhaId === antigo.maquininhaId);
    const cartao = mesmoAparelho
      ? { ...escolhido, maquininhaId: antigo.maquininhaId, cnpjCredenciadora: FORMAS_COM_CARTAO.has(dados.forma) ? antigo.cnpjCredenciadora ?? escolhido.cnpjCredenciadora : null }
      : escolhido;
    const descricaoOutro = dados.forma === "OUTRO" ? dados.descricaoOutro || null : null;
    const nsu = naMaquininha ? dados.nsu || null : null;
    const codigoAutorizacao = naMaquininha ? dados.codigoAutorizacao || null : null;
    const igual = antigo.forma === dados.forma && antigo.maquininhaId === cartao.maquininhaId
      && antigo.bandeiraCodigo === cartao.bandeiraCodigo && antigo.nsu === nsu && antigo.autorizacao === codigoAutorizacao && antigo.descricaoOutro === descricaoOutro;
    if (igual) throw invalido("Nada mudou: o pagamento já está registrado assim.");

    // O que valeu para a conta: o entregue menos o troco. Cartão e Pix não têm troco.
    const aplicado = arredondar(antigo.valor.minus(antigo.trocoValor));
    const linhas = await tx.$queryRaw<Array<{ status: string }>>`SELECT "status"::text FROM "PdvCaixa" WHERE "id" = ${antigo.caixaId} FOR SHARE`;
    // Caixa já entregue: a contagem dele não muda. O pedido de correção fica anotado para quem confere.
    const aplicada = linhas[0]?.status === "ABERTO";
    let novoPagamentoId: string | null = null;
    if (aplicada) {
      await tx.pdvPagamento.update({ where: { id: pagamentoId }, data: { status: "CANCELADO", trocoValor: 0 } });
      const criado = await tx.pdvPagamento.create({
        data: {
          clientId: novo.clientId, caixaId: antigo.caixaId, pedidoId: antigo.pedidoId, parteId: antigo.parteId, forma: dados.forma, valor: aplicado,
          ...cartao, descricaoOutro, nsu, autorizacao: codigoAutorizacao,
          pagadorRotulo: antigo.pagadorRotulo, integrado: false, lancadoPorId: autor.userId, operadorId: antigo.operadorId,
        },
      });
      novoPagamentoId = criado.id;
      if (!antigo.trocoValor.isZero()) {
        // Na conta ainda dividida o troco do pedido só é somado quando a última parte conclui.
        if (antigo.pedido.status === "FECHADO") await tx.pdvPedido.update({ where: { id: antigo.pedidoId }, data: { trocoValor: { decrement: antigo.trocoValor } } });
        if (antigo.parteId) await tx.pdvParte.update({ where: { id: antigo.parteId }, data: { trocoValor: { decrement: antigo.trocoValor } } });
      }
    }
    await registrarAjuste(tx, {
      clientId: dados.clientId, tipo: "CORRECAO_PAGAMENTO", pedidoId: antigo.pedidoId, turnoId: antigo.pedido.turnoId, caixaId: antigo.caixaId,
      motivo, motivoId, supervisorId, valorAntes: aplicado, valorDepois: aplicado,
      detalhe: {
        aplicada, pagamentoId, novoPagamentoId, ...(antigo.parteId ? { parteId: antigo.parteId } : {}),
        de: { forma: antigo.forma, maquininhaId: antigo.maquininhaId, nsu: antigo.nsu, autorizacao: antigo.autorizacao },
        para: { forma: dados.forma, maquininhaId: cartao.maquininhaId, nsu, autorizacao: codigoAutorizacao },
      },
    }, autor);
    return { aplicada };
  });
}
