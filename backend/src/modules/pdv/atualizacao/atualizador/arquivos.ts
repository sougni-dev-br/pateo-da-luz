// Os arquivos de combinação entre a loja e o atualizador, todos dentro da pasta das atualizações (PDV_ATUALIZACAO_DIR),
// e o ponteiro da versão em uso (plano §4.3). Tudo é gravado inteiro ou não é gravado (arquivo temporário + rename).
import { randomUUID } from "node:crypto";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { z } from "zod";

import { ehVersao } from "../versoes.js";

const versao = z.string().refine(ehVersao);

export const PASSOS = ["iniciado", "extraido", "parado", "backup", "migrando", "migrado", "apontado", "ligando"] as const;
export type Passo = (typeof PASSOS)[number];

export const esquemaDoPonteiro = z.object({ versao, anterior: versao.nullable(), trocadoEm: z.string().datetime() }).strict();
/** A troca em andamento. O nome do arquivo (`aplicando`) é o contrato com a procura de versão (U3). */
export const esquemaDaTroca = z.object({
  versaoDe: versao, versaoPara: versao, passo: z.enum(PASSOS), iniciadoEm: z.string().datetime(), backup: z.string().nullable(),
}).strict();
export const esquemaDoPedido = z.object({ versao, pedidoEm: z.string().datetime() }).strict();
export const esquemaDoResultado = z.object({
  versao, resultado: z.enum(["atualizada", "voltou", "recusada", "falhou"]), motivo: z.string(), em: z.string().datetime(),
}).strict();

export type Ponteiro = z.infer<typeof esquemaDoPonteiro>;
export type Troca = z.infer<typeof esquemaDaTroca>;
export type Pedido = z.infer<typeof esquemaDoPedido>;
export type Resultado = z.infer<typeof esquemaDoResultado>;

/**
 * O que só o atualizador escreve (a troca em andamento, o resultado, o bloqueio e a cópia do pacote em uso) fica em
 * `estado\` dentro da pasta das atualizações. O U6 deixa essa subpasta gravável só por SYSTEM e administradores: o
 * programa da loja (que roda com menos poder) pode ler, mas não forjar "uma troca interrompida" nem um resultado.
 */
export const SUBPASTA_DE_ESTADO = "estado";
export const pastaDeEstado = (pasta: string) => join(pasta, SUBPASTA_DE_ESTADO);

export const ARQUIVO_DA_TROCA = "aplicando";
export const ARQUIVO_DO_PEDIDO = "pedido.json";
export const ARQUIVO_DO_RESULTADO = "resultado.json";
/** Do programa da loja: qual resultado o gestor já leu (o PDV não escreve em `estado\`). */
export const ARQUIVO_DO_DISPENSADO = "dispensado.json";
export const ARQUIVO_DO_PONTEIRO = "atual.json";

async function gravar(caminho: string, conteudo: unknown, exclusivo = false) {
  await mkdir(join(caminho, ".."), { recursive: true });
  const temporario = `${caminho}.${randomUUID()}.novo`;
  await writeFile(temporario, JSON.stringify(conteudo, null, 2), { flag: "wx" });
  if (exclusivo) {
    // Só o primeiro vence: dois toques seguidos não geram dois pedidos.
    const { link, unlink } = await import("node:fs/promises");
    try { await link(temporario, caminho); } finally { await unlink(temporario); }
    return;
  }
  await rename(temporario, caminho);
}

async function ler<T>(caminho: string, esquema: z.ZodType<T>): Promise<T | null> {
  let texto: string;
  try {
    texto = await readFile(caminho, "utf8");
  } catch (erro) {
    if ((erro as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw erro;
  }
  // Arquivo ilegível não vira "não existe": quem chama decide (a troca ilegível, por exemplo, vale como interrompida).
  return esquema.parse(JSON.parse(texto));
}

export const lerPonteiro = (raiz: string) => ler(join(raiz, ARQUIVO_DO_PONTEIRO), esquemaDoPonteiro);
export const gravarPonteiro = (raiz: string, p: Ponteiro) => gravar(join(raiz, ARQUIVO_DO_PONTEIRO), esquemaDoPonteiro.parse(p));

const daTroca = (pasta: string) => join(pastaDeEstado(pasta), ARQUIVO_DA_TROCA);
export const lerTroca = (pasta: string) => ler(daTroca(pasta), esquemaDaTroca);
export const gravarTroca = (pasta: string, t: Troca) => gravar(daTroca(pasta), esquemaDaTroca.parse(t));
export const apagarTroca = (pasta: string) => rm(daTroca(pasta), { force: true });
export const trocaExiste = async (pasta: string) => (await readFile(daTroca(pasta)).then(() => true, (e: NodeJS.ErrnoException) => (e.code === "ENOENT" ? false : true)));

export const lerPedido = (pasta: string) => ler(join(pasta, ARQUIVO_DO_PEDIDO), esquemaDoPedido);
export const gravarPedido = (pasta: string, p: Pedido) => gravar(join(pasta, ARQUIVO_DO_PEDIDO), esquemaDoPedido.parse(p), true);
export const apagarPedido = (pasta: string) => rm(join(pasta, ARQUIVO_DO_PEDIDO), { force: true });

const doResultado = (pasta: string) => join(pastaDeEstado(pasta), ARQUIVO_DO_RESULTADO);
export const lerResultado = (pasta: string) => ler(doResultado(pasta), esquemaDoResultado);
export const gravarResultado = (pasta: string, r: Resultado) => gravar(doResultado(pasta), esquemaDoResultado.parse(r));
const esquemaDoDispensado = z.object({ em: z.string().datetime() }).strict();
export const dispensarResultado = (pasta: string, em: string) => gravar(join(pasta, ARQUIVO_DO_DISPENSADO), { em });
export const resultadoDispensado = async (pasta: string, resultado: Resultado) => (await ler(join(pasta, ARQUIVO_DO_DISPENSADO), esquemaDoDispensado).catch(() => null))?.em === resultado.em;

const ARQUIVO_DO_BLOQUEIO = "atualizador.lock";
/** Uma troca não leva horas: bloqueio mais velho que isto é de um processo que morreu sem soltar. */
const VALIDADE_DO_BLOQUEIO_MS = 3 * 60 * 60_000;
const vivo = (pid: number) => { try { process.kill(pid, 0); return true; } catch (e) { return (e as NodeJS.ErrnoException).code === "EPERM"; } };

/** Só um atualizador roda por vez (um segundo toque, o gatilho de boot e a recuperação não podem se atropelar). */
export async function adquirirBloqueio(pasta: string, agora: Date, pid = process.pid): Promise<(() => Promise<void>) | null> {
  const caminho = join(pastaDeEstado(pasta), ARQUIVO_DO_BLOQUEIO);
  await mkdir(pastaDeEstado(pasta), { recursive: true });
  for (let tentativa = 0; tentativa < 2; tentativa++) {
    try {
      await writeFile(caminho, JSON.stringify({ pid, em: agora.toISOString() }), { flag: "wx" });
      return () => rm(caminho, { force: true });
    } catch (erro) {
      if ((erro as NodeJS.ErrnoException).code !== "EEXIST") throw erro;
    }
    const dono = await readFile(caminho, "utf8").then((t) => JSON.parse(t) as { pid?: number; em?: string }, () => null);
    const recente = dono?.em && agora.getTime() - Date.parse(dono.em) < VALIDADE_DO_BLOQUEIO_MS;
    if (dono && typeof dono.pid === "number" && recente && dono.pid !== pid && vivo(dono.pid)) return null;
    await rm(caminho, { force: true }); // de um processo que já não existe
  }
  return null;
}
