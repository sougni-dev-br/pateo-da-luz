// O que a loja confere antes de aceitar uma versão: assinatura, formato, arquivo e se pode instalar.
// docs/pdv/PLANO_ATUALIZACAO.md §4.1 e §4.2. Nada aqui baixa nem instala.
import { createHash, createPublicKey, verify } from "node:crypto";
import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";

import { z } from "zod";

import { compararVersoes, ehVersao } from "./versoes.js";

// Leva o resumo de cada migration (cerca de 130 bytes cada).
const TAMANHO_MAXIMO_DO_MANIFESTO = 512 * 1024;

export class RecusaDeAtualizacao extends Error {}

export const nomeDoPacote = (versao: string) => `shine-pdv-${versao}.tar.gz`;

const versao = z.string().refine(ehVersao);
export const esquemaDoManifesto = z
  .object({
    formato: z.literal(1),
    versao,
    canal: z.enum(["piloto", "estavel"]),
    publicadaEm: z.string().datetime(),
    mudancas: z.array(z.string().min(1)).min(1),
    arquivo: z.object({ nome: z.string(), tamanho: z.number().int().positive(), sha256: z.string().regex(/^[0-9a-f]{64}$/) }).strict(),
    versaoMinima: versao,
    obrigatoriaAte: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
    migrations: z.array(z.object({ nome: z.string().regex(/^[0-9A-Za-z_]+$/), sha256: z.string().regex(/^[0-9a-f]{64}$/) }).strict()),
  })
  .strict()
  // O nome vira caminho no computador da loja: só o da própria versão, sem pasta nenhuma.
  .refine((m) => m.arquivo.nome === nomeDoPacote(m.versao));

export type Manifesto = z.infer<typeof esquemaDoManifesto>;

/** A assinatura é sobre os bytes do arquivo: só depois de conferida o conteúdo é lido. */
export function abrirManifesto(bytes: Buffer, assinatura: string, chavePublica: string | null): Manifesto {
  if (!chavePublica) throw new RecusaDeAtualizacao("Este programa não tem a chave pública das versões.");
  if (bytes.length > TAMANHO_MAXIMO_DO_MANIFESTO) throw new RecusaDeAtualizacao("Manifesto grande demais.");
  const chave = createPublicKey(chavePublica);
  if (chave.asymmetricKeyType !== "ed25519") throw new RecusaDeAtualizacao("A chave pública não é Ed25519.");
  if (!verify(null, bytes, chave, Buffer.from(assinatura.trim(), "base64"))) {
    throw new RecusaDeAtualizacao("A assinatura da versão não confere.");
  }
  let lido: unknown;
  try {
    lido = JSON.parse(bytes.toString("utf8"));
  } catch {
    throw new RecusaDeAtualizacao("Manifesto ilegível.");
  }
  const conferido = esquemaDoManifesto.safeParse(lido);
  if (!conferido.success) throw new RecusaDeAtualizacao("Manifesto fora do formato esperado por este programa.");
  return conferido.data;
}

export async function sha256DoArquivo(caminho: string): Promise<string> {
  const resumo = createHash("sha256");
  for await (const parte of createReadStream(caminho)) resumo.update(parte as Buffer);
  return resumo.digest("hex");
}

export async function conferirArquivo(caminho: string, manifesto: Manifesto): Promise<void> {
  const { size } = await stat(caminho);
  if (size !== manifesto.arquivo.tamanho) throw new RecusaDeAtualizacao("O tamanho do pacote não é o do manifesto.");
  if ((await sha256DoArquivo(caminho)) !== manifesto.arquivo.sha256) {
    throw new RecusaDeAtualizacao("O SHA-256 do pacote não é o do manifesto.");
  }
}

export function conferirSePodeInstalar(manifesto: Manifesto, loja: { versaoInstalada: string; canal: Manifesto["canal"] }): void {
  // A loja do piloto também recebe o que já é estável; o contrário não.
  if (manifesto.canal === "piloto" && loja.canal !== "piloto") {
    throw new RecusaDeAtualizacao("Versão do canal piloto: esta loja segue o estável.");
  }
  if (compararVersoes(manifesto.versao, loja.versaoInstalada) <= 0) {
    throw new RecusaDeAtualizacao("A versão oferecida não é posterior à instalada.");
  }
  if (compararVersoes(loja.versaoInstalada, manifesto.versaoMinima) < 0) {
    throw new RecusaDeAtualizacao(`Antes desta é preciso estar pelo menos na versão ${manifesto.versaoMinima}.`);
  }
}
