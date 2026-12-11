// De onde a loja procura versão nova e onde guarda o que baixou. Sem endereço, a atualização fica desligada e a
// loja continua vendendo; endereço errado também não impede a venda, só aparece como aviso na gestão.
import { posix, win32 } from "node:path";

import type { Manifesto } from "./manifesto.js";

export type ConfigDaAtualizacao = { base: string; canal: Manifesto["canal"]; pasta: string };
export type LeituraDaConfig = { config: ConfigDaAtualizacao | null; problema: string | null };

const CANAIS: readonly string[] = ["piloto", "estavel"];
const recusar = (problema: string): LeituraDaConfig => ({ config: null, problema });

export function configDaAtualizacao(env: Record<string, string | undefined>): LeituraDaConfig {
  const bruto = env.PDV_ATUALIZACAO_URL?.trim();
  if (!bruto) return { config: null, problema: null };

  let url: URL;
  try {
    url = new URL(bruto);
  } catch {
    return recusar("PDV_ATUALIZACAO_URL não é um endereço válido.");
  }
  // Pacote vindo de http poderia ser trocado no caminho; usuário e senha no endereço vazariam para o registro.
  if (url.protocol !== "https:" || url.username || url.password) {
    return recusar("PDV_ATUALIZACAO_URL precisa ser um endereço https, sem usuário e senha.");
  }
  if (url.search || url.hash) return recusar("PDV_ATUALIZACAO_URL não pode ter parâmetros nem âncora.");
  const canal = env.PDV_ATUALIZACAO_CANAL?.trim() || "estavel";
  if (!CANAIS.includes(canal)) return recusar("PDV_ATUALIZACAO_CANAL precisa ser piloto ou estavel.");
  const pasta = env.PDV_ATUALIZACAO_DIR?.trim();
  if (!pasta) return recusar("Defina PDV_ATUALIZACAO_DIR com a pasta onde guardar as versões baixadas.");
  // Relativo valeria a partir de onde o programa foi iniciado, e o atualizador não acharia a cópia.
  if (!win32.isAbsolute(pasta) && !posix.isAbsolute(pasta)) return recusar("PDV_ATUALIZACAO_DIR precisa ser um caminho completo.");

  return { config: { base: url.href.replace(/\/+$/, ""), canal: canal as Manifesto["canal"], pasta }, problema: null };
}
