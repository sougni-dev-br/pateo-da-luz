// Quantos backups guardar. O mais novo de todos nunca sai, e o que ficou para trás de uma atualização que deu
// errado vale mais que o diário comum.
import { rm } from "node:fs/promises";
import { join } from "node:path";

import type { InfoDoBackup, Motivo } from "./tipos.js";

export const RETENCAO_PADRAO: Record<Motivo, number> = { diario: 14, "antes-de-atualizar": 5, "antes-de-restaurar": 5 };

/** `infos` do mais novo para o mais velho. */
export function escolherParaApagar(infos: InfoDoBackup[], limites: Record<Motivo, number> = RETENCAO_PADRAO): InfoDoBackup[] {
  const vistos: Record<Motivo, number> = { diario: 0, "antes-de-atualizar": 0, "antes-de-restaurar": 0 };
  return infos.filter((info, posicao) => {
    vistos[info.motivo] += 1;
    // O mais novo de cada tipo nunca sai: é o último que se sabe inteiro daquele momento (uma atualização repetida
    // não pode empurrar para fora o backup anterior à primeira tentativa).
    return posicao > 0 && vistos[info.motivo] > Math.max(1, limites[info.motivo]);
  });
}

export async function aplicarRetencao(pasta: string, infos: InfoDoBackup[], limites?: Record<Motivo, number>): Promise<string[]> {
  const apagar = escolherParaApagar(infos, limites);
  for (const info of apagar) {
    // O dump é somente leitura; o `rm` do Node tira a marca antes de apagar.
    await rm(join(pasta, info.arquivo), { force: true });
    await rm(join(pasta, `${info.arquivo}.json`), { force: true });
  }
  return apagar.map((i) => i.arquivo);
}
