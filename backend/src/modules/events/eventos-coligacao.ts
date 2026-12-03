import { randomUUID } from "node:crypto";
import type { PrismaClient } from "@prisma/client";

// Coligação: dois ou três eventos feitos juntos. Não dá para deduzir pelas datas (organizadores
// diferentes caem na mesma semana por acaso), então é marcada à mão.

export const MAXIMO_NA_COLIGACAO = 5;

type Membro = { id: string; coalitionId?: string | null };

/** Edições por coligação; coligação que ficou com uma edição só não conta. */
export function coligacoes<T extends Membro>(edicoes: T[]): Map<string, T[]> {
  const mapa = new Map<string, T[]>();
  for (const e of edicoes) {
    if (e.coalitionId) mapa.set(e.coalitionId, [...(mapa.get(e.coalitionId) ?? []), e]);
  }
  return new Map([...mapa].filter(([, membros]) => membros.length > 1));
}

export type ResultadoDaColigacao = { ok: true; antes: unknown; depois: unknown } | { ok: false; status: number; message: string };

type Edicao = { id: string; title: string; days: Array<{ date: Date }> };

/** Edições que não se ligam à base nem indiretamente (A cruza B, B cruza C: C vale). */
export function semLigacao(base: Edicao, escolhidas: Edicao[]): Edicao | undefined {
  const datas = new Set(base.days.map((d) => d.date.getTime()));
  let soltas = escolhidas.filter((e) => e.id !== base.id);
  for (;;) {
    const ligadas = soltas.filter((e) => e.days.some((d) => datas.has(d.date.getTime())));
    if (!ligadas.length) return soltas[0];
    ligadas.flatMap((e) => e.days).forEach((d) => datas.add(d.date.getTime()));
    soltas = soltas.filter((e) => !ligadas.includes(e));
  }
}

/** A edição passa a estar coligada exatamente com `outras` (lista vazia desfaz). */
export async function definirColigacao(prisma: PrismaClient, editionId: string, outras: string[]): Promise<ResultadoDaColigacao> {
  const ids = [...new Set([editionId, ...outras])];
  const escolhidas = await prisma.eventEdition.findMany({ where: { id: { in: ids } }, include: { days: { select: { date: true } } } });
  const base = escolhidas.find((e) => e.id === editionId);
  if (!base || escolhidas.length !== ids.length) return { ok: false, status: 404, message: "Edição não encontrada." };
  const solta = semLigacao(base, escolhidas);
  if (solta) return { ok: false, status: 400, message: `"${solta.title}" não tem nenhum dia em comum com este evento.` };

  // Marcar alguém de outra coligação não pode desfazer a outra por tabela.
  const outrasColigacoes = [...new Set(escolhidas.flatMap((e) => (e.coalitionId && e.coalitionId !== base.coalitionId ? [e.coalitionId] : [])))];
  if (outrasColigacoes.length) {
    const deFora = await prisma.eventEdition.findMany({ where: { coalitionId: { in: outrasColigacoes }, id: { notIn: ids } }, select: { title: true } });
    if (deFora.length) {
      return { ok: false, status: 409, message: `Já existe coligação com ${deFora.map((e) => `"${e.title}"`).join(", ")}. Marque também ou desfaça aquela primeiro.` };
    }
  }

  const nova = ids.length > 1 ? (base.coalitionId ?? randomUUID()) : null;
  await prisma.$transaction(async (tx) => {
    // Quem estava na coligação desta edição e não foi escolhido sai dela.
    if (base.coalitionId) await tx.eventEdition.updateMany({ where: { coalitionId: base.coalitionId, id: { notIn: ids } }, data: { coalitionId: null } });
    await tx.eventEdition.updateMany({ where: { id: { in: ids } }, data: { coalitionId: nova } });
  });
  return { ok: true, antes: escolhidas.map((e) => ({ id: e.id, coalitionId: e.coalitionId })), depois: { edicoes: ids, coalitionId: nova } };
}
