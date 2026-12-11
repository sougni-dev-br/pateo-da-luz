// O comando do servidor da loja: lê os argumentos, chama a operação e mostra os códigos na tela. Os códigos só
// aparecem aqui: não vão para arquivo nem para log.
import { parseArgs } from "node:util";

import { safeErrorMessage } from "../../../shared/http-error.js";
import type { codigoDeEmergencia, codigoDePareamento, instalar } from "./instalacao.js";

export type Operacoes = {
  instalar: typeof instalar;
  codigoDeEmergencia: typeof codigoDeEmergencia;
  codigoDePareamento: typeof codigoDePareamento;
};

type Ambiente = { operacoes: Operacoes; ehAdministrador: () => boolean; escrever: (linha: string) => void };

const COMO_USAR = [
  "Como usar:",
  '  instalar --gestor "Nome 1" --gestor "Nome 2"   primeira instalação (uma vez só)',
  '  emergencia --gestor "Nome"                      senha de gestor esquecida ou bloqueada',
  "  parear                                          código novo para parear um aparelho",
];

const SO_ADMINISTRADOR = "Este comando só roda para o administrador do computador: abra o terminal como administrador.";

function lerArgumentos(args: string[]) {
  try {
    const { values, positionals } = parseArgs({ args, options: { gestor: { type: "string", multiple: true } }, allowPositionals: true });
    return positionals.length === 1 ? { comando: positionals[0], gestores: values.gestor ?? [] } : null;
  } catch {
    return null;
  }
}

/** Devolve o código de saída do programa. */
export async function executarComando(args: string[], { operacoes, ehAdministrador, escrever }: Ambiente): Promise<number> {
  const lidos = lerArgumentos(args);
  const conhecido = lidos && (lidos.comando === "instalar" || lidos.comando === "parear" || (lidos.comando === "emergencia" && lidos.gestores.length === 1));
  if (!lidos || !conhecido) {
    COMO_USAR.forEach(escrever);
    return 1;
  }
  // A instalação se protege sozinha (recusa se já houver gestor); os outros dois criam acesso num PDV em uso.
  if (lidos.comando !== "instalar" && !ehAdministrador()) {
    escrever(SO_ADMINISTRADOR);
    return 1;
  }
  try {
    if (lidos.comando === "instalar") {
      const { gestores, pareamento } = await operacoes.instalar(lidos.gestores);
      escrever("Instalação pronta. Os códigos abaixo valem uma vez e por 10 minutos.");
      escrever(`1. Abra o PDV neste computador e pareie o aparelho (terminal ${pareamento.terminal}): ${pareamento.codigo}`);
      escrever("2. Na tela, cada gestor toca no próprio nome, digita o código e escolhe a senha:");
      gestores.forEach((g) => escrever(`   ${g.nome}: ${g.codigo}`));
      escrever("Se algum código vencer, use os comandos parear e emergencia.");
    } else if (lidos.comando === "emergencia") {
      const { pessoa, codigo } = await operacoes.codigoDeEmergencia(lidos.gestores[0]);
      escrever(`Senha de ${pessoa} apagada. Na tela do aparelho, toque no nome e digite o código (10 minutos): ${codigo}`);
    } else {
      const { terminal, codigo } = await operacoes.codigoDePareamento();
      escrever(`Código de pareamento do terminal ${terminal} (10 minutos): ${codigo}`);
    }
    return 0;
  } catch (erro) {
    escrever(safeErrorMessage(erro, "Falhou."));
    return 1;
  }
}
