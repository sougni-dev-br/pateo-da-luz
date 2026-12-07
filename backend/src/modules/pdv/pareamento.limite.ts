// Limite de códigos de pareamento errados. Fica em memória, não no banco: o /parear não pede login, e cada erro
// gravado no PdvEvento seria uma linha imutável que qualquer um poderia criar à vontade.
// Dois tetos: por endereço (quem erra demais espera) e geral (endereço inventado não escapa: passou do teto, todo
// pareamento espera, e nada mais é gravado). Com uma instância do backend, o contador é um só.

export const MAX_FALHAS_POR_IP = 5;
export const MAX_FALHAS_GERAL = 30;
export const JANELA_FALHAS_MS = 10 * 60 * 1000;

const porIp = new Map<string, number[]>();
let geral: number[] = [];

const recentes = (lista: number[], agora: number) => lista.filter((t) => agora - t < JANELA_FALHAS_MS);

function limpar(agora: number) {
  geral = recentes(geral, agora);
  for (const [ip, lista] of porIp) {
    const vivas = recentes(lista, agora);
    if (vivas.length === 0) porIp.delete(ip);
    else porIp.set(ip, vivas);
  }
}

/** True: este endereço (ou o servidor inteiro) errou códigos demais nos últimos 10 minutos. */
export function pareamentoBloqueado(ip: string | null, agora = Date.now()): boolean {
  limpar(agora);
  if (geral.length >= MAX_FALHAS_GERAL) return true;
  return Boolean(ip) && (porIp.get(ip!)?.length ?? 0) >= MAX_FALHAS_POR_IP;
}

/** Conta um código errado. Só é chamada depois de pareamentoBloqueado dar false, então o mapa nunca passa do teto geral. */
export function contarFalhaDePareamento(ip: string | null, agora = Date.now()) {
  geral.push(agora);
  if (ip) porIp.set(ip, [...(porIp.get(ip) ?? []), agora]);
}

/** Só para testes. */
export function zerarLimitesDePareamento() {
  porIp.clear();
  geral = [];
}
