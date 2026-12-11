// Onde a loja guarda os backups. Sem pasta, o backup fica desligado e a loja avisa: venda não depende dele.
import { posix, win32 } from "node:path";

import type { ConfigDoBackup } from "./tipos.js";

export type LeituraDaConfigDoBackup = { config: ConfigDoBackup | null; problema: string | null };

const completo = (caminho: string) => win32.isAbsolute(caminho) || posix.isAbsolute(caminho);
const mesmo = (a: string, b: string) => a.replace(/[\\/]+$/, "").toLowerCase() === b.replace(/[\\/]+$/, "").toLowerCase();

export function configDoBackup(env: Record<string, string | undefined>): LeituraDaConfigDoBackup {
  const pasta = env.PDV_BACKUP_DIR?.trim();
  if (!pasta) return { config: null, problema: null };
  if (!completo(pasta)) return { config: null, problema: "PDV_BACKUP_DIR precisa ser um caminho completo." };
  const copia = env.PDV_BACKUP_COPIA_DIR?.trim() || null;
  if (copia && !completo(copia)) return { config: null, problema: "PDV_BACKUP_COPIA_DIR precisa ser um caminho completo." };
  // Uma cópia na mesma pasta não protege de nada.
  if (copia && mesmo(copia, pasta)) return { config: null, problema: "PDV_BACKUP_COPIA_DIR precisa ser outro lugar (de preferência outro disco)." };
  return { config: { pasta, copia }, problema: null };
}
