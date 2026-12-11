import type { PdvAjusteTipo, PdvEventoTipo, Prisma } from "@prisma/client";

import { chaveDoEvento, registrarEvento } from "./evento.service.js";
import type { Autor } from "./pdv.erros.js";
import { registrarNaTrilha } from "./trilha.service.js";

const EVENTO_DO_AJUSTE: Record<PdvAjusteTipo, PdvEventoTipo | null> = {
  DESCONTO: "DESCONTO",
  CANCELAMENTO_ITEM: "CANCELAMENTO_ITEM",
  CANCELAMENTO_PEDIDO: "CANCELAMENTO_PEDIDO",
  ESTORNO_PAGAMENTO: "ESTORNO_PAGAMENTO",
  TRANSFERENCIA_ITEM: "TRANSFERENCIA_ITEM",
  TRANSFERENCIA_MESA: "TRANSFERENCIA_MESA",
  JUNCAO: "JUNCAO",
  REMOCAO_TAXA_SERVICO: "TAXA_SERVICO",
  ACRESCIMO: "ACRESCIMO",
  SANGRIA: "SANGRIA",
  SUPRIMENTO: "SUPRIMENTO",
  REABERTURA: null,
  CANCELAMENTO_NOTA: "NOTA_CANCELADA",
  CORTESIA: "CORTESIA",
  CORRECAO_PAGAMENTO: "CORRECAO_PAGAMENTO",
};

export type Ajuste = {
  clientId: string;
  tipo: PdvAjusteTipo;
  motivo: string;
  motivoId?: string | null;
  pedidoId?: string | null;
  itemId?: string | null;
  turnoId?: string | null;
  caixaId?: string | null;
  supervisorId?: string | null;
  valorAntes?: Prisma.Decimal.Value | null;
  valorDepois?: Prisma.Decimal.Value | null;
  detalhe?: Prisma.InputJsonValue;
};

/**
 * Toda alteração sensível passa por aqui: grava PdvAjusteAuditoria (append-only), o evento da trilha e o AuditLog,
 * na mesma transação da ação.
 */
export async function registrarAjuste(tx: Prisma.TransactionClient, ajuste: Ajuste, autor: Autor) {
  const registro = await tx.pdvAjusteAuditoria.create({
    data: {
      clientId: ajuste.clientId,
      tipo: ajuste.tipo,
      motivo: ajuste.motivo,
      motivoId: ajuste.motivoId ?? null,
      pedidoId: ajuste.pedidoId ?? null,
      itemId: ajuste.itemId ?? null,
      turnoId: ajuste.turnoId ?? null,
      usuarioId: autor.userId,
      operadorId: autor.userId,
      supervisorId: ajuste.supervisorId ?? null,
      valorAntes: ajuste.valorAntes ?? null,
      valorDepois: ajuste.valorDepois ?? null,
      detalhe: ajuste.detalhe,
    },
  });
  const tipoEvento = EVENTO_DO_AJUSTE[ajuste.tipo];
  if (tipoEvento) {
    await registrarEvento(tx, autor, {
      chave: chaveDoEvento(ajuste.clientId), tipo: tipoEvento, turnoId: ajuste.turnoId, caixaId: ajuste.caixaId, pedidoId: ajuste.pedidoId, itemId: ajuste.itemId,
      supervisorId: ajuste.supervisorId, motivo: ajuste.motivo,
      antes: ajuste.valorAntes != null ? { valor: String(ajuste.valorAntes) } : undefined,
      depois: { ...(ajuste.valorDepois != null ? { valor: String(ajuste.valorDepois) } : {}), ...(ajuste.detalhe && typeof ajuste.detalhe === "object" ? { detalhe: ajuste.detalhe } : {}) },
    });
  }
  await registrarNaTrilha(tx, autor, {
    acao: `PDV_${ajuste.tipo}`,
    entidade: "PdvAjusteAuditoria",
    entidadeId: registro.id,
    depois: { ...ajuste, supervisorId: ajuste.supervisorId ?? null }
  });
  return registro;
}

/** Ajuste já gravado com este clientId (reenvio): a operação inteira já aconteceu. */
export const ajusteJaFeito = (tx: Prisma.TransactionClient, clientId: string) =>
  tx.pdvAjusteAuditoria.findUnique({ where: { clientId } });
