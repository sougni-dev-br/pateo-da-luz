// Uma migration que falhou numa atualização anterior (e cujo banco não foi restaurado, porque entrou venda depois do
// backup) fica registrada como falha, e o Prisma se recusa a aplicar qualquer outra (P3009). O atualizador marca essas
// falhas como revertidas antes de aplicar, para a nova tentativa não ficar presa para sempre.
import { readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";

import { ErroDeBackup } from "../backup/executar.js";
import {
  liberarMigrationsFalhas, migrationSaiDaTransacao, NOME_DE_MIGRATION, tabelaDeMigrationsAusente,
} from "../atualizacao/atualizador/migrations-falhas.js";

const SQL_COMUM = 'CREATE TABLE "X" ("id" integer);\nALTER TABLE "X" ADD COLUMN "a" text;\n';

type Montagem = { falhas?: string[] | Error; sql?: Record<string, string | null> };
const montar = ({ falhas = [], sql = {} }: Montagem = {}) => {
  const registro: string[] = [];
  const resolvidas: string[] = [];
  const dependencias = {
    listarFalhas: vi.fn(async () => { if (falhas instanceof Error) throw falhas; return falhas; }),
    lerSql: vi.fn(async (nome: string) => (nome in sql ? sql[nome] : SQL_COMUM)),
    marcarComoRevertida: vi.fn(async (nome: string) => { resolvidas.push(nome); }),
    registrar: (linha: string) => registro.push(linha),
  };
  return { dependencias, registro, resolvidas };
};

describe("liberarMigrationsFalhas", () => {
  it("não faz nada quando não há migration falha", async () => {
    const { dependencias, resolvidas, registro } = montar();
    await liberarMigrationsFalhas(dependencias);
    expect(resolvidas).toEqual([]);
    expect(registro).toEqual([]);
  });

  it("marca cada migration falha como revertida, na ordem, e registra no log", async () => {
    const { dependencias, resolvidas, registro } = montar({ falhas: ["20270104000000_pdv_a", "20270105000000_pdv_b"] });
    await liberarMigrationsFalhas(dependencias);
    expect(resolvidas).toEqual(["20270104000000_pdv_a", "20270105000000_pdv_b"]);
    expect(registro.join("\n")).toContain("20270104000000_pdv_a");
    expect(registro.join("\n")).toMatch(/revertida|tentar de novo/);
  });

  it("não engole um erro de consulta: a troca para com o motivo verdadeiro", async () => {
    const { dependencias, resolvidas } = montar({ falhas: new Error("password authentication failed") });
    const erro = await liberarMigrationsFalhas(dependencias).catch((e: unknown) => e);
    expect(erro).toBeInstanceOf(ErroDeBackup);
    expect((erro as Error).message).toContain("password authentication failed");
    expect(resolvidas).toEqual([]);
  });

  it("recusa um nome que não parece de migration, em vez de passá-lo adiante", async () => {
    const { dependencias, resolvidas } = montar({ falhas: ["20270104000000_ok", "--rolled-back; rm -rf"] });
    await expect(liberarMigrationsFalhas(dependencias)).rejects.toBeInstanceOf(ErroDeBackup);
    expect(resolvidas).toEqual([]);
  });

  it("não mexe numa falha que não é de uma migration deste pacote", async () => {
    const { dependencias, resolvidas } = montar({ falhas: ["20270104000000_pdv_a", "20270105000000_pdv_sumiu"], sql: { "20270105000000_pdv_sumiu": null } });
    const erro = await liberarMigrationsFalhas(dependencias).catch((e: unknown) => e);
    expect(erro).toBeInstanceOf(ErroDeBackup);
    expect((erro as Error).message).toContain("20270105000000_pdv_sumiu");
    expect(resolvidas).toEqual([]); // nenhuma é liberada: ou todas, ou nada
  });

  it("não libera uma migration que roda fora de transação: pode ter deixado efeito pela metade", async () => {
    const { dependencias, resolvidas } = montar({
      falhas: ["20270104000000_pdv_a"],
      sql: { "20270104000000_pdv_a": 'CREATE INDEX CONCURRENTLY "i" ON "X"("a");\n' },
    });
    const erro = await liberarMigrationsFalhas(dependencias).catch((e: unknown) => e);
    expect(erro).toBeInstanceOf(ErroDeBackup);
    expect((erro as Error).message).toContain("20270104000000_pdv_a");
    expect(resolvidas).toEqual([]);
  });

  it("para com uma mensagem clara quando não consegue marcar uma delas", async () => {
    const { dependencias, resolvidas } = montar({ falhas: ["20270104000000_pdv_a", "20270105000000_pdv_b"] });
    dependencias.marcarComoRevertida.mockRejectedValueOnce(new Error("sem conexão"));
    const erro = await liberarMigrationsFalhas(dependencias).catch((e: unknown) => e);
    expect(erro).toBeInstanceOf(ErroDeBackup);
    expect((erro as Error).message).toContain("20270104000000_pdv_a");
    expect((erro as Error).message).toContain("sem conexão");
    expect(resolvidas).toEqual([]);
  });

  it("quando a segunda falha ao marcar, a primeira já liberada fica no log e o erro cita a segunda", async () => {
    const { dependencias, resolvidas, registro } = montar({ falhas: ["20270104000000_pdv_a", "20270105000000_pdv_b"] });
    dependencias.marcarComoRevertida.mockImplementationOnce(async (nome: string) => { resolvidas.push(nome); }).mockRejectedValueOnce(new Error("caiu"));
    const erro = await liberarMigrationsFalhas(dependencias).catch((e: unknown) => e);
    expect((erro as Error).message).toContain("20270105000000_pdv_b");
    expect(resolvidas).toEqual(["20270104000000_pdv_a"]);
    expect(registro.join("\n")).toContain("20270104000000_pdv_a");
  });
});

describe("tabelaDeMigrationsAusente", () => {
  it("reconhece o erro do PostgreSQL de tabela inexistente (42P01) vindo do Prisma", () => {
    expect(tabelaDeMigrationsAusente({ code: "P2010", meta: { code: "42P01" } })).toBe(true);
  });
  it("não confunde com outros erros", () => {
    expect(tabelaDeMigrationsAusente({ code: "P2010", meta: { code: "28P01" } })).toBe(false);
    expect(tabelaDeMigrationsAusente(new Error("relation does not exist"))).toBe(false);
    expect(tabelaDeMigrationsAusente(null)).toBe(false);
  });
});

describe("migrationSaiDaTransacao", () => {
  it.each([
    'CREATE INDEX CONCURRENTLY "i" ON "X"("a");',
    "BEGIN;\nUPDATE \"X\" SET a = 1;\nCOMMIT;",
    "UPDATE \"X\" SET a = 1;\n  commit;",
    "START TRANSACTION;\nSELECT 1;",
  ])("pega: %s", (sql) => expect(migrationSaiDaTransacao(sql)).toBe(true));

  it.each([
    SQL_COMUM,
    'DO $$\nBEGIN\n  UPDATE "X" SET a = 1;\nEND;\n$$;', // BEGIN de bloco PL/pgSQL não é transação
    "-- comentário falando de CONCURRENTLY e COMMIT\nSELECT 1;".replace("CONCURRENTLY e COMMIT", "indices"),
  ])("deixa passar: %s", (sql) => expect(migrationSaiDaTransacao(sql)).toBe(false));
});

describe("as migrations reais do repositório", () => {
  const pasta = join(__dirname, "..", "..", "..", "..", "prisma", "migrations");
  const nomes = readdirSync(pasta, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name);

  it("todas têm nome que o atualizador aceita", () => {
    expect(nomes.length).toBeGreaterThan(100);
    expect(nomes.filter((n) => !NOME_DE_MIGRATION.test(n))).toEqual([]);
  });
});
