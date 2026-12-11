// Plano da atualização §4.4: migration publicada só acrescenta, para a versão anterior continuar rodando no banco
// novo. Quem precisa remover ou apertar uma regra escreve no próprio SQL:
// `-- pdv-atualizacao: remocao-liberada <motivo>`.
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import type { Manifesto } from "../../src/modules/pdv/atualizacao/manifesto.js";

type Publicadas = Manifesto["migrations"];

const LIBERACAO = /^--\s*pdv-atualizacao:\s*remocao-liberada\s+\S+/m;

/** Quebram a versão anterior em qualquer tabela. */
const SEMPRE = [
  /\bDROP\s+(TABLE|COLUMN|TYPE|SCHEMA|(MATERIALIZED\s+)?VIEW|FUNCTION|TRIGGER|SEQUENCE|INDEX|CONSTRAINT)\b/i,
  // No PostgreSQL a palavra COLUMN é opcional.
  /\bALTER\s+TABLE\b[\s\S]*?\bDROP\s+(?!CONSTRAINT\b|DEFAULT\b|NOT\s+NULL\b|EXPRESSION\b|IDENTITY\b)/i,
  /\bDROP\s+DEFAULT\b/i,
  /\bRENAME\b/i,
  /\bALTER\s+(COLUMN\s+)?"?\w+"?\s+(SET\s+DATA\s+)?TYPE\b/i,
  /\bSET\s+NOT\s+NULL\b/i,
  /\bTRUNCATE\b/i,
  /^\s*DELETE\s+FROM\b/i,
];

/** Quebram só em tabela que a versão anterior já usa: na que nasce na própria migration, não há o que quebrar. */
const EM_TABELA_QUE_JA_EXISTE = [
  /\bCREATE\s+UNIQUE\s+INDEX\b/i,
  /\bADD\s+CONSTRAINT\s+"?\w+"?\s+(UNIQUE|CHECK|PRIMARY\s+KEY|EXCLUDE)\b/i,
  /\bADD\s+(UNIQUE|CHECK|PRIMARY\s+KEY)\b/i,
];

const nomeSimples = (referencia: string) => referencia.replace(/"/g, "").split(".").pop()!;

/**
 * O SQL sem comentários e com o texto entre aspas simples vazio, numa passada só: um `/*` dentro de um comentário
 * de linha, ou um `--` dentro de um texto, não escondem o que vem depois.
 */
function soComandos(sql: string): string[] {
  return sql
    .replace(/'(?:[^']|'')*'|--[^\n]*|\/\*[\s\S]*?\*\//g, (achado) => (achado.startsWith("'") ? "''" : " "))
    .split(";");
}

function quebraAVersaoAnterior(sql: string): boolean {
  const comandos = soComandos(sql);
  const criadas = new Set(
    comandos.flatMap((comando) => {
      const achado = /\bCREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?([\w."]+)/i.exec(comando);
      return achado ? [nomeSimples(achado[1])] : [];
    }),
  );
  return comandos.some((comando) => {
    if (SEMPRE.some((padrao) => padrao.test(comando))) return true;
    const alvo = /\b(?:ALTER\s+TABLE\s+(?:IF\s+EXISTS\s+)?(?:ONLY\s+)?|CREATE\s+UNIQUE\s+INDEX\b[\s\S]*?\bON\s+(?:ONLY\s+)?)([\w."]+)/i.exec(comando);
    if (alvo && criadas.has(nomeSimples(alvo[1]))) return false;
    if (EM_TABELA_QUE_JA_EXISTE.some((padrao) => padrao.test(comando))) return true;
    // Coluna obrigatória sem valor padrão: a versão anterior grava sem ela.
    return alvo !== null && comando.split(/,(?![^(]*\))/).some((parte) =>
      /\bADD\s+(COLUMN\s+)?(IF\s+NOT\s+EXISTS\s+)?(?!CONSTRAINT\b)"?\w+"?\s/i.test(parte)
        && /\bNOT\s+NULL\b/i.test(parte) && !/\b(DEFAULT|GENERATED|SERIAL|BIGSERIAL)\b/i.test(parte));
  });
}

/** Nome e resumo de cada migration; a quebra de linha do Windows não conta como mudança. */
export function migrationsDaPasta(pasta: string): Publicadas {
  return readdirSync(pasta, { withFileTypes: true })
    .filter((item) => item.isDirectory() && existsSync(join(pasta, item.name, "migration.sql")))
    .map((item) => item.name)
    .sort()
    .map((nome) => {
      const sql = readFileSync(join(pasta, nome, "migration.sql"), "utf8").replace(/\r\n/g, "\n");
      return { nome, sha256: createHash("sha256").update(sql).digest("hex") };
    });
}

/**
 * Migrations ainda não publicadas que a versão anterior do programa não aguentaria. Vale a lista da última
 * publicação, e não a data no nome: uma migration vinda de outra linha pode ser "antiga" e nunca ter ido à loja.
 */
export function migrationsQueQuebram(pasta: string, publicadas: Publicadas | null): string[] {
  if (publicadas === null) return [];
  const atuais = new Map(migrationsDaPasta(pasta).map((m) => [m.nome, m.sha256]));
  const mexidas = publicadas.filter((m) => atuais.get(m.nome) !== m.sha256).map((m) => m.nome);
  if (mexidas.length > 0) throw new Error(`Migration já publicada mudou ou sumiu: ${mexidas.join(", ")}.`);
  const jaPublicadas = new Set(publicadas.map((m) => m.nome));
  return [...atuais.keys()].filter((nome) => {
    if (jaPublicadas.has(nome)) return false;
    const sql = readFileSync(join(pasta, nome, "migration.sql"), "utf8");
    return !LIBERACAO.test(sql) && quebraAVersaoAnterior(sql);
  });
}
