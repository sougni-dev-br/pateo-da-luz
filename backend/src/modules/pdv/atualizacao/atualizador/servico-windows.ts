// Parar e ligar o serviço do PDV no Windows (sc.exe). O nome do serviço vem da configuração; quem instala o serviço é o U6.
import { win32 } from "node:path";

export type Executor = (programa: string, args: string[]) => Promise<string>;
export type ControleDoServico = { parar(): Promise<void>; iniciar(): Promise<void> };

const ESTADOS: Record<string, string> = { "1": "parado", "2": "ligando", "3": "parando", "4": "rodando" };
// O sc.exe traduz o rótulo ("STATE" vira "ESTADO" no Windows em português), mas o número e o nome da constante
// (STOPPED, RUNNING...) não mudam. Por isso a leitura não depende do rótulo.
const LINHA_DE_ESTADO = /:\s*([1-7])\s+(?:STOPPED|START_PENDING|STOP_PENDING|RUNNING|CONTINUE_PENDING|PAUSE_PENDING|PAUSED)\b/;
const NOME_VALIDO = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,79}$/;

export function criarControleDoServico(
  nome: string,
  executar: Executor,
  esperar: (ms: number) => Promise<void>,
  { tentativas = 60, intervaloMs = 1000, sc = win32.join(process.env.SystemRoot ?? "C:\\Windows", "System32", "sc.exe") } = {},
): ControleDoServico {
  if (!NOME_VALIDO.test(nome)) throw new Error("PDV_SERVICO_NOME inválido.");

  const estado = async () => {
    const saida = await executar(sc, ["query", nome]);
    return ESTADOS[LINHA_DE_ESTADO.exec(saida)?.[1] ?? ""] ?? "desconhecido";
  };
  const ate = async (alvo: "parado" | "rodando", comando: "stop" | "start") => {
    if ((await estado()) === alvo) return;
    // O sc falha se o serviço já está no meio do caminho; o que vale é o estado final.
    await executar(sc, [comando, nome]).catch(() => undefined);
    for (let i = 0; i < tentativas; i++) {
      if ((await estado()) === alvo) return;
      await esperar(intervaloMs);
    }
    throw new Error(alvo === "parado" ? "O serviço do PDV não parou a tempo." : "O serviço do PDV não ligou a tempo.");
  };
  return { parar: () => ate("parado", "stop"), iniciar: () => ate("rodando", "start") };
}
