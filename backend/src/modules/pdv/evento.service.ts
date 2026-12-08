// Trilha do PDV: um evento por ação, gravado na mesma transação da ação. A tabela só aceita inclusão
// (trigger no banco). Nunca grava senha, PIN nem CPF/CNPJ completo.
import type { PdvEventoTipo, Prisma } from "@prisma/client";

import { prisma } from "../../config/database.js";
import { violouUnico, type Autor } from "./pdv.erros.js";

type Tx = Prisma.TransactionClient;

export type NovoEvento = {
  /** Derivada do clientId da ação: `<clientId>:evt:<n>`. O reenvio da mesma ação não duplica. */
  chave: string;
  tipo: PdvEventoTipo;
  turnoId?: string | null;
  caixaId?: string | null;
  pedidoId?: string | null;
  comandaId?: string | null;
  itemId?: string | null;
  pagamentoId?: string | null;
  supervisorId?: string | null;
  motivo?: string | null;
  antes?: Prisma.InputJsonValue;
  depois?: Prisma.InputJsonValue;
};

export const chaveDoEvento = (clientId: string, n = 1) => `${clientId}:evt:${n}`;

export async function registrarEvento(tx: Tx | typeof prisma, autor: Autor, evento: NovoEvento & { terminalId?: string | null }) {
  return tx.pdvEvento.create({
    data: {
      chave: evento.chave,
      tipo: evento.tipo,
      turnoId: evento.turnoId ?? autor.sessao?.turnoId ?? null,
      caixaId: evento.caixaId ?? null,
      pedidoId: evento.pedidoId ?? null,
      comandaId: evento.comandaId ?? null,
      itemId: evento.itemId ?? null,
      pagamentoId: evento.pagamentoId ?? null,
      terminalId: evento.terminalId ?? autor.sessao?.terminalId ?? null,
      sessaoId: autor.sessao?.id ?? null,
      aparelhoId: autor.aparelhoId ?? null,
      // Sempre a conta do ERP, nunca a pessoa (A1 §8.2): sem conta logada, fica vazio.
      usuarioSessaoId: autor.contaLogadaId ?? null,
      // Vazio só em eventos de acesso do próprio aparelho (o banco confere quais).
      operadorId: autor.userId || null,
      forma: autor.forma ?? "LOGIN",
      supervisorId: evento.supervisorId ?? null,
      motivo: evento.motivo ?? null,
      antes: evento.antes,
      depois: evento.depois,
    },
  });
}

/** A ação com este clientId já foi gravada (reenvio): não faz de novo. */
export async function eventoJaRegistrado(clientId: string, db: Tx | typeof prisma = prisma) {
  return db.pdvEvento.findUnique({ where: { chave: chaveDoEvento(clientId) }, select: { pedidoId: true, comandaId: true } });
}

/**
 * Duas requisições iguais ao mesmo tempo (o reenvio automático do navegador, um toque duplo): as duas passam pela
 * conferência, mas só uma grava o evento. A outra bate na chave única do evento, a transação inteira dela é desfeita
 * e aqui ela devolve null, para quem chamou responder como se tivesse dado certo.
 */
export async function gravarUmaVez<T>(chave: string, gravar: () => Promise<T>): Promise<T | null> {
  try {
    return await gravar();
  } catch (erro) {
    if (violouUnico(erro) && (await prisma.pdvEvento.findUnique({ where: { chave }, select: { id: true } }))) return null;
    throw erro;
  }
}

/** CPF/CNPJ nunca vai inteiro para a trilha: só o tipo e os dois últimos dígitos. */
export const documentoMascarado = (documento: string | null, tipo: string | null) =>
  documento ? { tipo, final: documento.slice(-2) } : null;
