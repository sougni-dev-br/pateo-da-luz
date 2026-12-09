// Envio da comanda à térmica pela rede (TCP, porta 9100 por padrão). Só endereço IPv4 da rede local: o servidor
// não abre conexão para fora a partir de um cadastro.
import { mkdir, writeFile } from "node:fs/promises";
import net from "node:net";
import path from "node:path";

export type Destino = { host: string; porta: number };
export type Impressora = (destino: Destino, bytes: Buffer, texto: string) => Promise<void>;

const ESPERA_MS = 5_000;

/** Portas das térmicas de rede (RAW/JetDirect). Outras portas não: o teste de impressão não serve para varrer a rede. */
export const PORTA_MINIMA = 9100;
export const PORTA_MAXIMA = 9109;

/**
 * IPv4 literal e canônico (sem zero à esquerda, que algumas bibliotecas leem como octal) em 10/8, 172.16/12 ou
 * 192.168/16. 127/8 só fora de produção (testes e impressora simulada).
 */
export function enderecoDaRedeLocal(host: string): boolean {
  if (!net.isIPv4(host)) return false;
  const partes = host.split(".");
  if (partes.some((p) => p.length > 1 && p.startsWith("0"))) return false;
  const [a, b] = partes.map(Number);
  if (a === 127) return process.env.NODE_ENV !== "production";
  return a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168);
}

/** Envio pela rede só no servidor da loja (PDV_IMPRESSAO_REDE=1): na nuvem a térmica nunca é alcançável. */
export const impressaoPelaRede = () => process.env.PDV_IMPRESSAO_REDE === "1";
export const impressaoLigada = () => impressaoPelaRede() || Boolean(process.env.PDV_IMPRESSORA_SIMULADA);

export const impressoraDeRede: Impressora = (destino, bytes) => new Promise((resolve, reject) => {
  if (!impressaoPelaRede()) { reject(new Error("impressão desligada neste servidor (só no servidor da loja)")); return; }
  if (!enderecoDaRedeLocal(destino.host) || destino.porta < PORTA_MINIMA || destino.porta > PORTA_MAXIMA) {
    reject(new Error("endereço fora da rede local")); return;
  }
  const socket = net.createConnection({ host: destino.host, port: destino.porta });
  let feito = false;
  const terminar = (erro?: Error) => {
    if (feito) return;
    feito = true;
    socket.destroy();
    if (erro) reject(erro); else resolve();
  };
  socket.setTimeout(ESPERA_MS, () => terminar(new Error("a impressora não respondeu")));
  socket.on("error", (e: NodeJS.ErrnoException) => terminar(new Error(e.code === "ECONNREFUSED" ? "a impressora recusou a conexão" : e.code === "EHOSTUNREACH" ? "impressora fora da rede" : e.message)));
  socket.on("connect", () => socket.end(bytes, () => terminar()));
});

/** Desenvolvimento: grava cada comanda como .txt numa pasta, no lugar da térmica (PDV_IMPRESSORA_SIMULADA=<pasta>). */
export const impressoraSimulada = (pasta: string): Impressora => async (destino, _bytes, texto) => {
  await mkdir(pasta, { recursive: true });
  const nome = `${new Date().toISOString().replace(/[:.]/g, "-")}-${destino.host}-${destino.porta}.txt`;
  await writeFile(path.join(pasta, nome), texto, "utf8");
};

let atual: Impressora | null = null;
/** Testes trocam a impressora; null volta ao padrão (simulada pela variável, ou a de rede). */
export function usarImpressora(impressora: Impressora | null) { atual = impressora; }
export function impressora(): Impressora {
  if (atual) return atual;
  const pasta = process.env.PDV_IMPRESSORA_SIMULADA;
  return pasta ? impressoraSimulada(pasta) : impressoraDeRede;
}
