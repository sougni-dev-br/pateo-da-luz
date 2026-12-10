import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, test } from "vitest";

// A4: a linha de Salão do PDV nativo é única por dia, garantida pelo banco. Conferida também
// num Postgres real (ver o PR); aqui o teste trava o desenho para ninguém "simplificar" depois.
const pasta = join(__dirname, "../../../../../prisma/migrations");
const dir = readdirSync(pasta).find((n) => /^\d{14}_salao_pdv_nativo_unico$/.test(n));
const sql = dir ? readFileSync(join(pasta, dir, "migration.sql"), "utf8") : "";
const comando = sql.split("\n").filter((l) => !l.trim().startsWith("--")).join("\n");

describe("migration do índice único do PDV nativo no Salão", () => {
  test("existe e só cria índice (nada de DROP, ALTER, DELETE ou UPDATE)", () => {
    expect(dir).toBeTruthy();
    expect(comando).toMatch(/CREATE UNIQUE INDEX IF NOT EXISTS "RevenueEntry_salao_pdv_nativo_dia_uniq"/);
    expect(comando).not.toMatch(/\b(DROP|ALTER|DELETE|UPDATE|INSERT)\b/i);
  });

  test("é pelo dia do calendário, não pelo instante", () => {
    expect(comando).toMatch(/\(\("date"::date\), "channel"\)/);
  });

  test("vale só para o PDV nativo e deixa a linha cancelada de fora", () => {
    expect(comando).toMatch(/WHERE "sourcePlatform" = 'PDV_NATIVO' AND "status" <> 'CANCELLED'/);
  });
});
