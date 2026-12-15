// Fase A1 (c): o que dá para provar sem banco. O script de preenchimento não se separa da migration, toda coluna de
// pessoa do PDV entra no preenchimento, e a conta de permissões do PDV dá o mesmo que a do ERP.
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, test } from "vitest";

import { combinarPermissoes } from "../../../security/menu-permissions.js";
import { ACOES_PDV, CHAVES_PDV, permissoesEfetivas, type Acoes, type ChavePdv } from "../../permissoes.js";
import { ajustesNecessarios } from "../papeis.js";

const RAIZ = resolve(dirname(fileURLToPath(import.meta.url)), "../../../../..");
const ler = (caminho: string) => readFileSync(resolve(RAIZ, caminho), "utf8").replace(/\r\n/g, "\n");

const INICIO = "-- ── Preenchimento da A1 (docs";
const FIM = "-- ── Preenchimento da A1 ── fim";

function corpoDoPreenchimento(sql: string) {
  const inicio = sql.indexOf(INICIO);
  const fim = sql.indexOf(FIM);
  expect(inicio, "marcador de início").toBeGreaterThanOrEqual(0);
  expect(fim, "marcador de fim").toBeGreaterThan(inicio);
  return sql.slice(inicio, fim + FIM.length);
}

const semComentarios = (sql: string) => sql.replace(/--.*$/gm, "");

describe("A1: script de preenchimento", () => {
  const migration = ler("prisma/migrations/20261218090100_pdv_a1_separacao/migration.sql");
  const script = ler("scripts/pdv-a1-preencher.sql");

  test("o script tem exatamente o mesmo corpo da migration", () => {
    expect(corpoDoPreenchimento(script)).toBe(corpoDoPreenchimento(migration));
  });

  test("todo INSERT do preenchimento é idempotente", () => {
    const corpo = semComentarios(corpoDoPreenchimento(migration));
    const inserts = corpo.match(/INSERT INTO/g) ?? [];
    const semConflito = corpo.match(/ON CONFLICT DO NOTHING/g) ?? [];
    expect(inserts.length).toBe(4);
    expect(semConflito.length).toBe(inserts.length);
  });

  test("o preenchimento não apaga nem altera nada", () => {
    expect(semComentarios(corpoDoPreenchimento(migration))).not.toMatch(/\b(DELETE|UPDATE|TRUNCATE|DROP|ALTER)\b/);
  });
});

// Tabelas novas da A1 (e as de depois, como PdvPreferencias): guardam a pessoa do próprio PDV, com chave estrangeira,
// não um id que precise virar pessoa.
const TABELAS_DA_A1 = new Set(["PdvPessoa", "PdvPapel", "PdvPapelPermissao", "PdvPessoaPermissao", "PdvCategoria", "PdvAuditoria", "PdvCodigoSenha", "PdvPreferencias", "FiscalOcorrencia"]);
/** Colunas de pessoa criadas depois da contração (PR (g)): o preenchimento não roda mais, então não precisam estar nele. */
const DEPOIS_DA_CONTRACAO = new Set(["NotaFiscal.canceladaPorId", "NotaFiscal.cancelamentoSupervisorId", "TurnoCaixa.confirmadoPorId"]);
const DO_PDV = /^(Pdv|Fiscal|NotaFiscal|TurnoCaixa)/;
const DE_PESSOA = /(Por|^usuario|^operador|^supervisor|^responsavel|^autor|^user|^pessoa)Id$/;

/** Colunas String de pessoa das tabelas do PDV, lidas do schema.prisma (com o nome da coluna no banco). */
function colunasDePessoa(schema: string) {
  const colunas: string[] = [];
  for (const [, modelo, corpo] of schema.matchAll(/^model (\w+) \{\n([\s\S]*?)^\}/gm)) {
    if (!DO_PDV.test(modelo) || TABELAS_DA_A1.has(modelo)) continue;
    const tabela = /@@map\("([^"]+)"\)/.exec(corpo)?.[1] ?? modelo;
    for (const linha of corpo.split("\n")) {
      const campo = /^\s+(\w+)\s+String\??(\s|$)/.exec(linha);
      if (!campo || !DE_PESSOA.test(campo[1])) continue;
      const coluna = /@map\("([^"]+)"\)/.exec(linha)?.[1] ?? campo[1];
      if (!DEPOIS_DA_CONTRACAO.has(`${tabela}.${coluna}`)) colunas.push(`${tabela}.${coluna}`);
    }
  }
  return colunas.sort();
}

/** Pares tabela.coluna que o CTE `usados` do preenchimento lê. */
function colunasNoPreenchimento(sql: string) {
  const usados = /WITH usados AS \(([\s\S]*?)\n\)/.exec(corpoDoPreenchimento(sql))?.[1] ?? "";
  return [...usados.matchAll(/SELECT "(\w+)"(?: AS id)? FROM "(\w+)"/g)].map(([, coluna, tabela]) => `${tabela}.${coluna}`);
}

describe("A1: cobertura das colunas de pessoa", () => {
  test("toda coluna de pessoa do PDV entra no preenchimento", () => {
    const noSchema = colunasDePessoa(ler("prisma/schema.prisma"));
    const noPreenchimento = new Set(colunasNoPreenchimento(ler("scripts/pdv-a1-preencher.sql")));
    expect(noSchema.length).toBeGreaterThan(20);
    expect(noSchema.filter((c) => !noPreenchimento.has(c))).toEqual([]);
  });

  test("o preenchimento não lê coluna que não existe no schema", () => {
    const noSchema = new Set(colunasDePessoa(ler("prisma/schema.prisma")));
    const foraDoPdv = (c: string) => c.startsWith("AuditLog.");
    expect(colunasNoPreenchimento(ler("scripts/pdv-a1-preencher.sql")).filter((c) => !foraDoPdv(c) && !noSchema.has(c))).toEqual([]);
  });
});

// ── Equivalência das permissões ─────────────────────────────────────────────────────────────────────────────────────

/** As 64 combinações de ações. */
const COMBINACOES: Acoes[] = Array.from({ length: 1 << ACOES_PDV.length }, (_, n) =>
  Object.fromEntries(ACOES_PDV.map((acao, i) => [acao, Boolean(n & (1 << i))])) as Acoes);
const OPCOES: Array<Acoes | undefined> = [undefined, ...COMBINACOES];
const PERFIS = ["ADMIN", "GESTAO_COMPLETA", "ESTOQUISTA", "VISUALIZACAO"] as const;

function soDoPdv(mapa: Record<string, Acoes>) {
  return Object.fromEntries(CHAVES_PDV.map((chave) => [chave, mapa[chave]]));
}

function comUmaChave(chave: ChavePdv, acoes: Acoes | undefined) {
  return acoes ? { [chave]: acoes } : {};
}

describe("A1: a conta de permissões do PDV é a do ERP", () => {
  test("perfil × padrão do perfil × ajuste individual, em todas as combinações", () => {
    const chave: ChavePdv = "pdv-supervisao";
    let casos = 0;
    for (const perfil of PERFIS) {
      for (const doPerfil of OPCOES) {
        for (const ajuste of OPCOES) {
          const erp = combinarPermissoes(perfil, comUmaChave(chave, doPerfil), comUmaChave(chave, ajuste));
          const pdv = permissoesEfetivas({ tudo: perfil === "ADMIN", permissoes: comUmaChave(chave, doPerfil) }, comUmaChave(chave, ajuste));
          expect(pdv, `${perfil} ${JSON.stringify(doPerfil)} ${JSON.stringify(ajuste)}`).toEqual(soDoPdv(erp));
          casos += 1;
        }
      }
    }
    expect(casos).toBe(PERFIS.length * OPCOES.length * OPCOES.length);
  });

  test("casos que o plano cita", () => {
    const tudo: Acoes = { view: true, create: true, edit: true, delete: true, approve: true, admin: true };
    const nada: Acoes = { view: false, create: false, edit: false, delete: false, approve: false, admin: false };
    const soAdmin: Acoes = { ...nada, admin: true };
    const semVer: Acoes = { ...nada, create: true };
    // ADMIN com ajuste zerado continua com tudo.
    expect(permissoesEfetivas({ tudo: true, permissoes: {} }, { pdv: nada }).pdv).toEqual(tudo);
    // Ajuste zerado bloqueia o que o papel dá.
    expect(permissoesEfetivas({ tudo: false, permissoes: { pdv: tudo } }, { pdv: nada }).pdv).toEqual(nada);
    // `administrar` sozinho dá tudo; ação sem `ver` ganha `ver`.
    expect(permissoesEfetivas(null, { pdv: soAdmin }).pdv).toEqual(tudo);
    expect(permissoesEfetivas(null, { pdv: semVer }).pdv).toEqual({ ...semVer, view: true });
    // Sem papel e sem ajuste, nada.
    expect(permissoesEfetivas(null, {})).toEqual(Object.fromEntries(CHAVES_PDV.map((c) => [c, nada])));
  }, 30_000); // Muitas combinações: sob a suíte inteira passa de 5 s.

  test("papel + ajustes que o script grava reproduzem o efetivo do ERP", () => {
    const chave: ChavePdv = "pdv-turno";
    for (const perfil of PERFIS) {
      for (const doPerfil of OPCOES) {
        for (const ajuste of OPCOES) {
          const erp = soDoPdv(combinarPermissoes(perfil, comUmaChave(chave, doPerfil), comUmaChave(chave, ajuste)));
          const papel = { tudo: perfil === "ADMIN", permissoes: comUmaChave(chave, doPerfil) };
          const ajustes = ajustesNecessarios(papel, erp as Record<ChavePdv, Acoes>);
          expect(permissoesEfetivas(papel, ajustes)).toEqual(erp);
          // Só grava ajuste onde o papel dá outra coisa.
          if (ajuste === undefined || perfil === "ADMIN") expect(ajustes).toEqual({});
        }
      }
    }
  }, 30_000);
});
