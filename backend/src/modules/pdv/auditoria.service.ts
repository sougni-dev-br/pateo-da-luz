import type { PdvAjusteTipo, Prisma } from "@prisma/client";

import { auditLog } from "../security/security-utils.js";
import type { Autor } from "./pdv.erros.js";

export type Ajuste = {
  clientId: string;
  tipo: PdvAjusteTipo;
  motivo: string;
  pedidoId?: string | null;
  itemId?: string | null;
  turnoId?: string | null;
  supervisorId?: string | null;
  valorAntes?: Prisma.Decimal.Value | null;
  valorDepois?: Prisma.Decimal.Value | null;
  detalhe?: Prisma.InputJsonValue;
};

/** Toda alteração sensível passa por aqui: grava PdvAjusteAuditoria (append-only) e AuditLog na mesma transação. */
export async function registrarAjuste(tx: Prisma.TransactionClient, ajuste: Ajuste, autor: Autor) {
  const registro = await tx.pdvAjusteAuditoria.create({
    data: {
      clientId: ajuste.clientId,
      tipo: ajuste.tipo,
      motivo: ajuste.motivo,
      pedidoId: ajuste.pedidoId ?? null,
      itemId: ajuste.itemId ?? null,
      turnoId: ajuste.turnoId ?? null,
      usuarioId: autor.userId,
      supervisorId: ajuste.supervisorId ?? null,
      valorAntes: ajuste.valorAntes ?? null,
      valorDepois: ajuste.valorDepois ?? null,
      detalhe: ajuste.detalhe,
    },
  });
  await auditLog({
    userId: autor.userId,
    action: `PDV_${ajuste.tipo}`,
    entity: "PdvAjusteAuditoria",
    entityId: registro.id,
    newValue: { ...ajuste, supervisorId: ajuste.supervisorId ?? null },
    ipAddress: autor.ipAddress,
    userAgent: autor.userAgent,
  }, tx);
  return registro;
}

/** Ajuste já gravado com este clientId (reenvio): a operação inteira já aconteceu. */
export const ajusteJaFeito = (tx: Prisma.TransactionClient, clientId: string) =>
  tx.pdvAjusteAuditoria.findUnique({ where: { clientId } });
