import { z } from "zod";

export const MOTIVOS = ["diario", "antes-de-atualizar", "antes-de-restaurar"] as const;
export type Motivo = (typeof MOTIVOS)[number];

/** O nome vira caminho no computador: só este formato, sem pasta nenhuma. */
export const NOME_DO_BACKUP = /^shine-pdv-\d{8}T\d{6}Z-(diario|antes-de-atualizar|antes-de-restaurar)\.dump$/;

export const esquemaDoBackup = z.object({
  formato: z.literal(1),
  arquivo: z.string().regex(NOME_DO_BACKUP),
  criadoEm: z.string().datetime(),
  motivo: z.enum(MOTIVOS),
  /** A versão do programa que gravou o banco: é a que sabe ler este backup. */
  versaoDoPrograma: z.string(),
  tamanho: z.number().int().positive(),
  sha256: z.string().regex(/^[0-9a-f]{64}$/),
}).strict();
export type InfoDoBackup = z.infer<typeof esquemaDoBackup>;

export type ConfigDoBackup = { pasta: string; copia: string | null };

/** O instante que o nome do arquivo diz (AAAAMMDDTHHMMSSZ). O nome é o que manda: o manifesto ao lado não tem como mentir sobre ele. */
export function instanteDoNome(arquivo: string): string {
  const [, a, m, d, h, mi, se] = /-(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z-/.exec(arquivo) ?? [];
  return `${a}-${m}-${d}T${h}:${mi}:${se}.000Z`;
}
