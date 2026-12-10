// Motivos padronizados de cancelamento, desconto e cortesia.
import type { PdvMotivoTipo } from "@prisma/client";

import { prisma } from "../../config/database.js";
import { auditar } from "./trilha.service.js";
import { conflito, invalido, naoEncontrado, violouUnico, type Autor } from "./pdv.erros.js";

export const listarMotivos = (soAtivos = false) =>
  prisma.pdvMotivo.findMany({ where: soAtivos ? { ativo: true } : {}, orderBy: [{ tipo: "asc" }, { nome: "asc" }], select: { id: true, tipo: true, nome: true, ativo: true } });

/** O texto que vai para o histórico: o nome do motivo escolhido, com o complemento; sem motivo escolhido, o texto digitado. */
export async function resolverMotivo(tipo: PdvMotivoTipo, dados: { motivo?: string; motivoId?: string }) {
  const complemento = dados.motivo?.trim() ?? "";
  if (!dados.motivoId) return { motivo: complemento, motivoId: null };
  const padrao = await prisma.pdvMotivo.findUnique({ where: { id: dados.motivoId } });
  if (!padrao || !padrao.ativo || padrao.tipo !== tipo) throw invalido("Este motivo não está mais disponível. Escolha outro.");
  return { motivo: complemento ? `${padrao.nome}: ${complemento}` : padrao.nome, motivoId: padrao.id };
}

export async function salvarMotivo(id: string | null, dados: { tipo: PdvMotivoTipo; nome: string; ativo: boolean }, autor: Autor) {
  if (id) {
    const atual = await prisma.pdvMotivo.findUnique({ where: { id }, select: { tipo: true } });
    if (!atual) throw naoEncontrado("Motivo");
    if (atual.tipo !== dados.tipo) throw invalido("O tipo do motivo não muda: crie outro.");
  }
  let motivo;
  try {
    motivo = id ? await prisma.pdvMotivo.update({ where: { id }, data: { nome: dados.nome, ativo: dados.ativo } }) : await prisma.pdvMotivo.create({ data: dados });
  } catch (erro) {
    if (violouUnico(erro)) throw conflito("Já existe este motivo.");
    throw erro;
  }
  await auditar(autor, { acao: id ? "PDV_MOTIVO_ALTERADO" : "PDV_MOTIVO_CRIADO", entidade: "PdvMotivo", entidadeId: motivo.id, depois: dados });
  return motivo;
}
