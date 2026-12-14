import { prisma } from "../../config/database.js";

/** Preferências de tela da pessoa do PDV. Só aparência: não muda permissão, venda nem caixa, e não vai à trilha. */
export type Preferencias = {
  mostrarMesasLivres: boolean;
  permanecerNaMesa: boolean;
  exibirPosicaoNaMesa: boolean;
};

export const PREFERENCIAS_PADRAO: Preferencias = {
  mostrarMesasLivres: true, permanecerNaMesa: true, exibirPosicaoNaMesa: false,
};

const CAMPOS = { mostrarMesasLivres: true, permanecerNaMesa: true, exibirPosicaoNaMesa: true } as const;

/** As preferências de quem está operando; sem nada salvo, o padrão. */
export async function minhasPreferencias(pessoaId: string): Promise<Preferencias> {
  return (await prisma.pdvPreferencias.findUnique({ where: { pessoaId }, select: CAMPOS })) ?? { ...PREFERENCIAS_PADRAO };
}

/** Salva só o que veio; o resto fica como estava (ou no padrão). */
export async function salvarPreferencias(pessoaId: string, dados: Partial<Preferencias>): Promise<Preferencias> {
  return prisma.pdvPreferencias.upsert({
    where: { pessoaId },
    create: { ...PREFERENCIAS_PADRAO, ...dados, pessoaId },
    update: dados,
    select: CAMPOS,
  });
}
