// Limites de códigos errados, em memória e não no banco. Servem a dois códigos de uso único:
// - o de pareamento: o /parear não pede login, e cada erro gravado no PdvEvento seria uma linha imutável que qualquer
//   um poderia criar à vontade. Dois tetos: por endereço (quem erra demais espera) e geral (endereço inventado não
//   escapa: passou do teto, todo pareamento espera, e nada mais é gravado);
// - o de cadastro de senha (A1 §8.4): o aparelho já está pareado, então o teto é por aparelho.
// Com uma instância do backend, cada contador é um só.

export const MAX_FALHAS_POR_IP = 5;
export const MAX_FALHAS_GERAL = 30;
export const JANELA_FALHAS_MS = 10 * 60 * 1000;
export const MAX_FALHAS_CODIGO_SENHA_POR_APARELHO = 5;

type Limite = { porChave: number; geral: number | null; janelaMs: number };

function limiteDeFalhas({ porChave: maxPorChave, geral: maxGeral, janelaMs }: Limite) {
  const porChave = new Map<string, number[]>();
  let geral: number[] = [];
  const recentes = (lista: number[], agora: number) => lista.filter((t) => agora - t < janelaMs);

  function limpar(agora: number) {
    geral = recentes(geral, agora);
    for (const [chave, lista] of porChave) {
      const vivas = recentes(lista, agora);
      if (vivas.length === 0) porChave.delete(chave);
      else porChave.set(chave, vivas);
    }
  }

  return {
    bloqueado(chave: string | null, agora: number) {
      limpar(agora);
      if (maxGeral !== null && geral.length >= maxGeral) return true;
      return Boolean(chave) && (porChave.get(chave!)?.length ?? 0) >= maxPorChave;
    },
    /** Só é chamada depois de `bloqueado` dar false, então o mapa nunca passa do teto. */
    contar(chave: string | null, agora: number) {
      if (maxGeral !== null) geral.push(agora);
      if (chave) porChave.set(chave, [...(porChave.get(chave) ?? []), agora]);
    },
    /** Conta a tentativa já, antes de qualquer espera: pedidos simultâneos não passam do teto juntos. */
    reservar(chave: string | null, agora: number) {
      if (this.bloqueado(chave, agora)) return false;
      this.contar(chave, agora);
      return true;
    },
    /** Devolve a tentativa reservada que deu certo (ou que nem chegou a ser um palpite). */
    devolver(chave: string | null, momento: number) {
      const sem = (lista: number[]) => {
        const i = lista.lastIndexOf(momento);
        return i < 0 ? lista : [...lista.slice(0, i), ...lista.slice(i + 1)];
      };
      geral = sem(geral);
      if (chave) porChave.set(chave, sem(porChave.get(chave) ?? []));
    },
    zerar() {
      porChave.clear();
      geral = [];
    },
  };
}

const pareamento = limiteDeFalhas({ porChave: MAX_FALHAS_POR_IP, geral: MAX_FALHAS_GERAL, janelaMs: JANELA_FALHAS_MS });
const codigoSenha = limiteDeFalhas({ porChave: MAX_FALHAS_CODIGO_SENHA_POR_APARELHO, geral: null, janelaMs: JANELA_FALHAS_MS });

/** Reserva uma tentativa de pareamento; false se este endereço (ou o servidor inteiro) errou códigos demais. */
export const reservarTentativaDePareamento = (ip: string | null, agora = Date.now()) => pareamento.reservar(ip, agora);
/** O código estava certo (ou nem chegou a ser um palpite): a tentativa não conta como erro. */
export const devolverTentativaDePareamento = (ip: string | null, momento: number) => pareamento.devolver(ip, momento);

/** Reserva uma tentativa de código de cadastro de senha neste aparelho; false se já errou demais nos últimos 10 minutos. */
export const reservarTentativaDeCodigoSenha = (aparelhoId: string, agora = Date.now()) => codigoSenha.reservar(aparelhoId, agora);
/** O código estava certo: a tentativa reservada não conta como erro. */
export const devolverTentativaDeCodigoSenha = (aparelhoId: string, momento: number) => codigoSenha.devolver(aparelhoId, momento);

/** Só para testes. */
export function zerarLimitesDePareamento() {
  pareamento.zerar();
  codigoSenha.zerar();
}
