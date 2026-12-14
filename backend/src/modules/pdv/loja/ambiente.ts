// O que o servidor da loja exige do ambiente para subir (A3, plano §3.1). As mensagens dizem o nome da variável,
// nunca o valor.
import { existsSync } from "node:fs";
import { join } from "node:path";

import { PAGINA_DA_LOJA } from "./telas.js";

type Ambiente = Record<string, string | undefined>;

/**
 * A loja imprime sem ninguém precisar lembrar de ligar: só o programa da loja chama isto (a nuvem nunca alcança a
 * térmica). PDV_IMPRESSAO_REDE=0 desliga; com a impressora simulada, nada sai pela rede.
 */
export const impressaoDaLoja = (env: Ambiente) => env.PDV_IMPRESSAO_REDE ?? (env.PDV_IMPRESSORA_SIMULADA ? undefined : "1");

export function problemasDoAmbiente(env: Ambiente, minutosDoFuso: number, existe: (caminho: string) => boolean = existsSync): string[] {
  const problemas: string[] = [];
  if (!env.DATABASE_URL) problemas.push("Defina DATABASE_URL com o banco da loja.");
  // As datas de competência e a numeração por ano dependem do fuso do processo.
  if (minutosDoFuso !== 0) problemas.push("O programa precisa rodar em UTC: defina TZ=UTC.");
  if (env.NODE_ENV !== "production") return problemas;

  if (!env.FISCAL_CHAVE_MESTRA) problemas.push("Defina FISCAL_CHAVE_MESTRA (a chave própria desta loja).");
  else if (Buffer.from(env.FISCAL_CHAVE_MESTRA.trim(), "base64").length !== 32) problemas.push("FISCAL_CHAVE_MESTRA precisa ter 32 bytes em base64.");
  // Sem isto a fila de impressão não liga e as comandas deixam de sair, sem erro nenhum.
  if (env.PDV_IMPRESSAO_REDE !== "1") problemas.push("Defina PDV_IMPRESSAO_REDE=1 para as comandas de produção saírem.");
  // Sem as raízes ICP-Brasil a conexão com a SEFAZ falha e toda nota cairia em contingência.
  const raizes = env.FISCAL_SEFAZ_CA_ARQUIVO;
  if (!raizes) problemas.push("Defina FISCAL_SEFAZ_CA_ARQUIVO com o arquivo das raízes ICP-Brasil.");
  else if (!existe(raizes)) problemas.push("O arquivo de FISCAL_SEFAZ_CA_ARQUIVO não existe.");
  const telas = env.PDV_TELAS_DIR;
  if (!telas) problemas.push("Defina PDV_TELAS_DIR com a pasta das telas da loja.");
  else if (!existe(join(telas, PAGINA_DA_LOJA))) problemas.push("PDV_TELAS_DIR não tem as telas: gere com npm run build:loja.");
  return problemas;
}
