// Peça comum da conta dividida, usada pelo fechamento de parte (sem NFC-e) e pela autorização da nota da parte.
import { comoTexto, somar, ZERO } from "../../shared/dinheiro.js";
import { auditLog } from "../security/security-utils.js";
import { registrarEvento } from "./evento.service.js";
import type { Autor } from "./pdv.erros.js";
import type { Tx } from "./pedido.base.js";

/**
 * Fecha a conta dividida quando todas as partes em vigor concluíram. Chamar com o pedido já travado (FOR UPDATE):
 * duas partes concluindo ao mesmo tempo contam uma depois da outra, e só a última fecha. Idempotente.
 */
export async function concluirDivisaoSeCompleta(tx: Tx, pedidoId: string, autor: Autor) {
  const pedido = await tx.pdvPedido.findUnique({ where: { id: pedidoId }, select: { status: true, comandaId: true, turnoId: true, total: true } });
  if (!pedido || pedido.status !== "DIVIDIDA") return false;
  const partes = await tx.pdvParte.findMany({ where: { pedidoId, status: { not: "SUBSTITUIDA" } }, select: { ordem: true, status: true, trocoValor: true } });
  if (partes.length === 0 || partes.some((p) => p.status !== "CONCLUIDA")) return false;
  const comNota = await tx.notaFiscal.count({ where: { pedidoId, parteId: { not: null }, estado: "AUTORIZADA" } });
  const troco = somar(ZERO, ...partes.map((p) => p.trocoValor));
  await tx.pdvPedido.update({
    where: { id: pedidoId },
    data: { status: "FECHADO", fechadoEm: new Date(), fechadoPorId: autor.userId, trocoValor: troco, ...(comNota > 0 ? { documentoTipo: "NFCE" as const } : {}) },
  });
  await tx.pdvComanda.update({ where: { id: pedido.comandaId }, data: { status: "FECHADA" } });
  const depois = { total: comoTexto(pedido.total), troco: comoTexto(troco), partes: partes.length, notas: comNota };
  await registrarEvento(tx, autor, {
    chave: `divisao:${pedidoId}:fechada`, tipo: "CONTA_FECHADA", turnoId: pedido.turnoId, pedidoId, comandaId: pedido.comandaId, depois,
  });
  await auditLog({
    userId: autor.userId, action: "PDV_CONTA_FECHADA", entity: "PdvPedido", entityId: pedidoId, newValue: { ...depois, dividida: true },
    ipAddress: autor.ipAddress, userAgent: autor.userAgent,
  }, tx);
  return true;
}
