// Restaurar o banco da loja de um backup (plano §4.4). Só é seguro quando NADA foi vendido desde o backup: restaurar
// apagaria vendas e notas emitidas. Havendo movimento, quem volta é só o programa (migration só acrescenta).
// Quem chama (o atualizador, U5) já parou o programa: restaurar com o programa ligado derrubaria as conexões dele.
import { createReadStream } from "node:fs";
import { copyFile, mkdtemp, rm, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { createInterface } from "node:readline";

import { conferirBackup, fazerBackup, sha256De, type Dependencias, type ResultadoDoBackup } from "./backup.js";
import { ambienteDoPg, conexaoDe, programaDoPg } from "./conexao.js";
import { ErroDeBackup } from "./executar.js";
import type { InfoDoBackup } from "./tipos.js";

export type Movimento = { pedidos: number; pagamentos: number; notas: number; turnos: number };
export type ContarMovimento = (desde: Date) => Promise<Movimento>;

const ROTULOS: Record<keyof Movimento, [string, string]> = {
  pedidos: ["pedido", "pedidos"], pagamentos: ["pagamento", "pagamentos"], notas: ["nota fiscal", "notas fiscais"], turnos: ["turno", "turnos"],
};

export const haMovimento = (m: Movimento) => Object.values(m).some((n) => n > 0);

export function descreverMovimento(m: Movimento): string {
  return (Object.keys(ROTULOS) as (keyof Movimento)[])
    .filter((chave) => m[chave] > 0)
    .map((chave) => `${m[chave]} ${ROTULOS[chave][m[chave] === 1 ? 0 : 1]}`)
    .join(", ");
}

/**
 * O script que o pg_restore gera é rodado pelo psql, que entende comandos próprios (\\! roda programa, \\connect troca de
 * banco). Um backup adulterado poderia usá-los: por isso só passa script feito de SQL comum. Dentro de um bloco COPY
 * (dados), vale qualquer coisa até a linha "\\.".
 */
export async function conferirScriptDeRestauracao(caminho: string): Promise<void> {
  let dentroDeCopy = false;
  let numero = 0;
  for await (const linha of createInterface({ input: createReadStream(caminho, "utf8"), crlfDelay: Infinity })) {
    numero += 1;
    if (dentroDeCopy) {
      if (linha === "\\.") dentroDeCopy = false;
      continue;
    }
    if (/^COPY\s.*\sFROM\s+stdin\b/i.test(linha)) dentroDeCopy = true;
    else if (/\bPROGRAM\b/i.test(linha) && /^\s*COPY\b/i.test(linha)) throw new ErroDeBackup(`O backup tem um comando que não é de dados (linha ${numero}). Não vou restaurar.`);
    else if (/^\s*\\/.test(linha) && !/^\\(un)?restrict(\s|$)/.test(linha)) throw new ErroDeBackup(`O backup tem um comando que não é de dados (linha ${numero}). Não vou restaurar.`);
  }
}

export type ResultadoDaRestauracao = { restaurado: InfoDoBackup; guardaDoEstadoAnterior: ResultadoDoBackup };

export async function restaurarBackup(nome: string, d: Dependencias & { contarMovimento: ContarMovimento }): Promise<ResultadoDaRestauracao> {
  // 1. O arquivo é o que foi gravado e o PostgreSQL consegue lê-lo.
  const info = await conferirBackup(d.config.pasta, nome, d);
  if (Date.parse(info.criadoEm) > d.agora().getTime() + 60_000) throw new ErroDeBackup("A data deste backup está no futuro. Não vou restaurar.");
  const desde = new Date(info.criadoEm);
  const recusarSeHouverMovimento = async () => {
    const movimento = await d.contarMovimento(desde);
    if (haMovimento(movimento)) {
      throw new ErroDeBackup(`Não dá para restaurar: depois deste backup entraram ${descreverMovimento(movimento)}. Restaurar apagaria isso. Volte só o programa.`);
    }
  };
  // 2. Nada foi vendido depois dele.
  await recusarSeHouverMovimento();
  // 3. O estado de agora é guardado antes: restaurar também tem volta.
  const guardaDoEstadoAnterior = await fazerBackup("antes-de-restaurar", d);
  // 4. Tudo ou nada. `pg_restore --clean` só derruba o que está NO backup: uma tabela criada depois (por uma migration
  // que falhou, por exemplo) ficaria, e a nova tentativa da migration quebraria. Por isso o banco é refeito do zero:
  // o backup vira um script, e o psql roda "apagar o schema + recriar tudo" numa transação só.
  // O que se restaura é uma CÓPIA conferida, numa pasta nova: trocar o arquivo original no meio do caminho não vale.
  const env = ambienteDoPg(conexaoDe(d.databaseUrl), d.env);
  const temporaria = await mkdtemp(join(d.config.pasta, ".restauracao-"));
  try {
    const copia = join(temporaria, "backup.dump");
    await copyFile(join(d.config.pasta, nome), copia);
    if ((await stat(copia)).size !== info.tamanho || (await sha256De(copia)) !== info.sha256) throw new ErroDeBackup("O arquivo do backup mudou durante a restauração.");
    const script = join(temporaria, "restauracao.sql");
    const limpeza = join(temporaria, "limpar.sql");
    await d.executar(programaDoPg("pg_restore", d.env), ["--no-owner", "--no-acl", "--file", script, copia], env);
    await conferirScriptDeRestauracao(script);
    // O banco pode ter recebido uma venda enquanto o backup do estado atual era feito: conta de novo, agora.
    await recusarSeHouverMovimento();
    await writeFile(limpeza, "SET lock_timeout = '10s';\nDROP SCHEMA IF EXISTS public CASCADE;\nCREATE SCHEMA public;\n", { flag: "wx" });
    await d.executar(programaDoPg("psql", d.env), ["--no-psqlrc", "--quiet", "--set", "ON_ERROR_STOP=1", "--single-transaction", "--file", limpeza, "--file", script], env);
  } finally {
    await rm(temporaria, { recursive: true, force: true });
  }
  return { restaurado: info, guardaDoEstadoAnterior };
}
