// O que o servidor da loja exige do ambiente para subir (A3, plano §3.1). As mensagens dizem o nome da variável,
// nunca o valor.
import { existsSync } from "node:fs";

type Ambiente = Record<string, string | undefined>;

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
  return problemas;
}
