// O comando de backup do servidor da loja: fazer, listar, conferir e restaurar. Roda no próprio computador, com o
// mesmo ambiente do programa. É por aqui que o atualizador (U5) pede o backup antes de trocar de versão.
import { parseArgs } from "node:util";

import { safeErrorMessage } from "../../../shared/http-error.js";
import { conferirBackup, fazerBackup, listarBackups, listarTodosOsBackups, type Dependencias } from "./backup.js";
import { descreverMovimento, restaurarBackup, type ContarMovimento } from "./restaurar.js";
import { aplicarRetencao } from "./retencao.js";
import { localDoMotivo, motivoDoNome, MOTIVOS, type Motivo } from "./tipos.js";

type Ambiente = {
  /** Null: backup desligado (sem PDV_BACKUP_DIR). */
  dependencias: Dependencias | null;
  problemaDaConfiguracao: string | null;
  contarMovimento: ContarMovimento;
  ehAdministrador: () => boolean;
  escrever: (linha: string) => void;
};

const COMO_USAR = [
  "Como usar:",
  "  fazer [--motivo diario|antes-de-atualizar]   faz um backup agora",
  "  listar                                       mostra os backups guardados",
  "  conferir <arquivo>                           confere se o backup está inteiro",
  "  restaurar <arquivo> --confirmo               volta o banco para aquele backup (programa parado)",
];

const SO_ADMINISTRADOR = "Restaurar só roda para o administrador do computador: abra o terminal como administrador.";
const PARADO = "Pare o PDV antes de restaurar e confirme com --confirmo: restaurar troca o banco inteiro.";

const quando = (iso: string) => new Date(iso).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo" });
const emMb = (bytes: number) => `${(bytes / 1024 ** 2).toFixed(1).replace(".", ",")} MB`;

function lerArgumentos(args: string[]) {
  try {
    const { values, positionals } = parseArgs({ args, options: { motivo: { type: "string" }, confirmo: { type: "boolean" } }, allowPositionals: true });
    return { comando: positionals[0], arquivo: positionals[1], extras: positionals.length > 2, motivo: values.motivo, confirmo: Boolean(values.confirmo) };
  } catch {
    return null;
  }
}

/** Devolve o código de saída do programa. */
export async function executarBackup(args: string[], ambiente: Ambiente): Promise<number> {
  const { dependencias, problemaDaConfiguracao, contarMovimento, ehAdministrador, escrever } = ambiente;
  const lidos = lerArgumentos(args);
  const usos = { fazer: 0, listar: 0, conferir: 1, restaurar: 1 } as const;
  const comando = lidos?.comando as keyof typeof usos | undefined;
  const argumentosOk = lidos && comando && comando in usos && !lidos.extras && Boolean(lidos.arquivo) === (usos[comando] === 1);
  if (!lidos || !comando || !argumentosOk) {
    COMO_USAR.forEach(escrever);
    return 1;
  }
  if (!dependencias) {
    escrever(problemaDaConfiguracao ?? "O backup não está ligado: defina PDV_BACKUP_DIR com a pasta dos backups.");
    return 1;
  }
  try {
    if (comando === "listar") {
      const infos = await listarTodosOsBackups(dependencias.config);
      if (infos.length === 0) escrever("Nenhum backup guardado.");
      infos.forEach((i) => escrever(`${i.arquivo}  ${quando(i.criadoEm)}  ${emMb(i.tamanho)}  versão ${i.versaoDoPrograma}`));
    } else if (comando === "conferir") {
      const info = await conferirBackup(localDoMotivo(dependencias.config, motivoDoNome(lidos.arquivo)).pasta, lidos.arquivo, dependencias);
      escrever(`Backup inteiro: ${info.arquivo} (${quando(info.criadoEm)}, ${emMb(info.tamanho)}).`);
    } else if (comando === "fazer") {
      const motivo = (lidos.motivo ?? "diario") as Motivo;
      if (!MOTIVOS.includes(motivo) || motivo === "antes-de-restaurar") {
        escrever("O motivo precisa ser diario ou antes-de-atualizar.");
        return 1;
      }
      const { info, copia } = await fazerBackup(motivo, dependencias);
      const guardadoEm = localDoMotivo(dependencias.config, motivo).pasta;
      await aplicarRetencao(guardadoEm, await listarBackups(guardadoEm));
      escrever(`Backup feito: ${info.arquivo} (${emMb(info.tamanho)}).`);
      escrever(copia === "ok" ? "Cópia no segundo meio: conferida." : copia === "falhou" ? "ATENÇÃO: a cópia no segundo meio falhou. O backup existe só neste disco." : "Sem segundo meio configurado: o backup existe só neste disco.");
      // O atualizador só segue se a cópia que configurou deu certo.
      if (copia === "falhou") return 2;
    } else {
      if (!ehAdministrador()) {
        escrever(SO_ADMINISTRADOR);
        return 1;
      }
      if (!lidos.confirmo) {
        escrever(PARADO);
        return 1;
      }
      const { restaurado, guardaDoEstadoAnterior } = await restaurarBackup(lidos.arquivo, { ...dependencias, contarMovimento });
      escrever(`Banco restaurado para ${quando(restaurado.criadoEm)}. O estado de antes ficou guardado em ${guardaDoEstadoAnterior.info.arquivo}.`);
    }
    return 0;
  } catch (erro) {
    escrever(safeErrorMessage(erro, "O backup falhou."));
    return 1;
  }
}

export { descreverMovimento };
