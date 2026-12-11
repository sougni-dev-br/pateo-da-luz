// O backup diário do programa em funcionamento: ao ligar (com um respiro) e de hora em hora, faz um se o último
// diário tem mais de 24 horas. Depois aplica a retenção.
import { listarBackups, type ResultadoDoBackup } from "./backup.js";
import { aplicarRetencao } from "./retencao.js";

export const INTERVALO_DA_CONFERENCIA_MS = 60 * 60_000;
const ATRASO_DA_PRIMEIRA_CONFERENCIA_MS = 5 * 60_000;
const UM_DIA_MS = 24 * 60 * 60_000;

type Dependencias = { pasta: string; fazer: () => Promise<ResultadoDoBackup>; agora: () => number };

/** Devolve true se fez um backup agora. Nunca lança: o programa não pode cair por causa do backup. */
export function criarBackupDiario({ pasta, fazer, agora }: Dependencias) {
  let rodando = false;
  return async function conferir(): Promise<boolean> {
    if (rodando) return false;
    rodando = true;
    try {
      const infos = await listarBackups(pasta);
      const ultimo = infos.find((i) => i.motivo === "diario");
      if (ultimo && agora() - Date.parse(ultimo.criadoEm) < UM_DIA_MS) return false;
      await fazer();
      await aplicarRetencao(pasta, await listarBackups(pasta));
      return true;
    } catch (erro) {
      console.error("Backup diário falhou:", erro instanceof Error ? erro.message : erro);
      return false;
    } finally {
      rodando = false;
    }
  };
}

export function iniciarBackupDiario(conferir: () => Promise<boolean>, intervaloMs = INTERVALO_DA_CONFERENCIA_MS, atrasoMs = ATRASO_DA_PRIMEIRA_CONFERENCIA_MS) {
  setTimeout(() => void conferir(), atrasoMs).unref();
  setInterval(() => void conferir(), intervaloMs).unref();
}
