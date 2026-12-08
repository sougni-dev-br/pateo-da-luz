// Fronteira do PDV com o ERP (A1, plano §11): fora de pdv/erp/ponte-erp.ts, nenhum arquivo de pdv/ nem de fiscal/
// (desde o PR (g)) importa código do ERP nem lê tabelas do ERP. Fora de pdv/ e fiscal/, só podem ser importados
// config/ e shared/. Pacotes (express, @prisma/client, zod...) são livres. Desde a contração, o PdvProduto não tem
// mais relação com o cardápio do ERP no Prisma: o compilador já barra `dish`/`product`, e `categoria` é a do PDV.
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

const PASTA_PDV = join(dirname(fileURLToPath(import.meta.url)), "..");
const PASTA_FISCAL = resolve(PASTA_PDV, "..", "fiscal");
const PASTA_SRC = resolve(PASTA_PDV, "..", "..");
const EXCECAO = join("erp", "ponte-erp.ts");
const PERMITIDOS_FORA_DO_PDV = ["modules/pdv/", "modules/fiscal/", "config/", "shared/"];

const MODELOS_DO_ERP = [
  "user", "userMenuPermission", "roleMenuPermission", "dishCategory", "dish", "product", "company", "auditLog", "notification", "notificationRecipient",
];
const TABELAS_DO_ERP = [
  "User", "UserMenuPermission", "RoleMenuPermission", "DishCategory", "Dish", "Product", "Company", "AuditLog", "Notification", "NotificationRecipient",
];

const REGRAS: Array<{ nome: string; padrao: RegExp }> = [
  { nome: "lê tabela do ERP pelo Prisma", padrao: new RegExp(`\\.(?:${MODELOS_DO_ERP.join("|")})\\s*\\.\\s*(?:find\\w*|count|aggregate|groupBy|create\\w*|update\\w*|upsert|delete\\w*)\\b`) },
  { nome: "SQL cru em tabela do ERP", padrao: new RegExp(`"(?:${TABELAS_DO_ERP.join("|")})"`) },
];

/** Tudo o que o arquivo importa: `from "x"`, `import "x"` (só efeito) e `import("x")`. */
function importados(codigo: string) {
  return [...codigo.matchAll(/(?:\bfrom\s+|\bimport\s+|\bimport\s*\(\s*)["']([^"']+)["']/g)].map((m) => m[1]);
}

/** Imports relativos que saem do PDV e do fiscal para algo que não é config/ ou shared/. */
function importsDoErp(arquivo: string, codigo: string) {
  return importados(codigo)
    .filter((alvo) => alvo.startsWith("."))
    .map((alvo) => relative(PASTA_SRC, resolve(dirname(arquivo), alvo)).split(sep).join("/"))
    .filter((alvo) => !PERMITIDOS_FORA_DO_PDV.some((p) => alvo.startsWith(p)));
}

function violacoes(arquivo: string, codigo: string) {
  return [
    ...importsDoErp(arquivo, codigo).map((alvo) => `importa ${alvo}`),
    ...REGRAS.filter((r) => r.padrao.test(codigo)).map((r) => r.nome),
  ];
}

function arquivosDoPdv(pasta: string): string[] {
  return readdirSync(pasta, { withFileTypes: true }).flatMap((item) => {
    const caminho = join(pasta, item.name);
    if (item.isDirectory()) return item.name === "__tests__" ? [] : arquivosDoPdv(caminho);
    return item.name.endsWith(".ts") ? [caminho] : [];
  });
}

describe("fronteira do PDV com o ERP", () => {
  const servico = join(PASTA_PDV, "turno.service.ts");
  const daPonte = join(PASTA_PDV, "erp", "ponte.ts");

  it("as regras reconhecem cada forma de chegar ao ERP", () => {
    expect(violacoes(servico, `import { auditLog } from "../security/security-utils.js";`)).toEqual(["importa modules/security/security-utils.js"]);
    expect(violacoes(servico, `import "../avisos/registrar.js";`)).toEqual(["importa modules/avisos/registrar.js"]);
    expect(violacoes(servico, `const m = await import("../inventory/estoque.service.js");`)).toEqual(["importa modules/inventory/estoque.service.js"]);
    expect(violacoes(daPonte, `import { x } from "../../notifications/whatsapp.service.js";`)).toEqual(["importa modules/notifications/whatsapp.service.js"]);
    expect(violacoes(servico, `await tx.user.findMany({ where: {} })`)).toEqual(["lê tabela do ERP pelo Prisma"]);
    expect(violacoes(servico, `prisma.dishCategory\n  .findUnique({ where })`)).toEqual(["lê tabela do ERP pelo Prisma"]);
    expect(violacoes(join(PASTA_FISCAL, "cadastros.service.ts"), `await prisma.company.findMany({ where })`)).toEqual(["lê tabela do ERP pelo Prisma"]);
    expect(violacoes(join(PASTA_FISCAL, "emissao", "emissao.service.ts"), `import { auditLog } from "../../security/security-utils.js";`))
      .toEqual(["importa modules/security/security-utils.js"]);
    expect(violacoes(servico, 'await db.$queryRaw`SELECT "name" FROM "User"`')).toEqual(["SQL cru em tabela do ERP"]);
  });

  it("não acusa o que é do próprio PDV", () => {
    expect(violacoes(servico, `import { ponte } from "./erp/ponte.js";`)).toEqual([]);
    expect(violacoes(daPonte, `import type { AcaoPdv } from "../permissoes.js";`)).toEqual([]);
    expect(violacoes(servico, `import { prisma } from "../../config/database.js";\nimport { somar } from "../../shared/dinheiro.js";`)).toEqual([]);
    expect(violacoes(servico, `import { salvarEmitente } from "../fiscal/cadastros.service.js";`)).toEqual([]);
    expect(violacoes(servico, `import express from "express";\nimport { randomUUID } from "node:crypto";`)).toEqual([]);
    expect(violacoes(servico, `await prisma.pdvProduto.findMany({ select: { categoriaId: true } })`)).toEqual([]);
    expect(violacoes(servico, `await prisma.pdvProduto.findMany({ select: { categoria: { select: { nome: true } } } })`)).toEqual([]);
    expect(violacoes(join(PASTA_FISCAL, "cadastros.service.ts"), `import { ponte } from "../pdv/erp/ponte.js";`)).toEqual([]);
    expect(violacoes(servico, `const usuarios = await ponte().usuarios(ids); usuarios.map((u) => u.nome)`)).toEqual([]);
    expect(violacoes(servico, 'UPDATE "PdvSenha" SET "tentativasFalhas" = 0')).toEqual([]);
  });

  it("nenhum arquivo de pdv/ ou fiscal/, fora da ponte do ERP, chega ao ERP", () => {
    const doPdv = arquivosDoPdv(PASTA_PDV);
    const doFiscal = arquivosDoPdv(PASTA_FISCAL);
    expect(doPdv.map((a) => relative(PASTA_PDV, a))).toContain(EXCECAO);
    expect(doFiscal.length).toBeGreaterThan(5);
    const excecao = join(PASTA_PDV, EXCECAO);
    const encontrados = [...doPdv, ...doFiscal]
      .filter((a) => a !== excecao)
      .flatMap((a) => violacoes(a, readFileSync(a, "utf8")).map((v) => `${relative(PASTA_SRC, a).split(sep).join("/")}: ${v}`));
    expect(encontrados).toEqual([]);
  });

  it("só a trilha do PDV copia no AuditLog: toda ação de gestão passa pela PdvAuditoria (A1 (e), D-A1-7)", () => {
    const quemCopia = [...arquivosDoPdv(PASTA_PDV), ...arquivosDoPdv(PASTA_FISCAL)]
      .filter((a) => !a.startsWith(join(PASTA_PDV, "erp")) && /\bauditarNoErp\s*\(/.test(readFileSync(a, "utf8")))
      .map((a) => relative(PASTA_PDV, a).split(sep).join("/"));
    expect(quemCopia).toEqual(["trilha.service.ts"]);
  });

  it("a ponte do ERP é mesmo o lugar que fala com o ERP", () => {
    const arquivo = join(PASTA_PDV, EXCECAO);
    const achados = violacoes(arquivo, readFileSync(arquivo, "utf8"));
    expect(achados).toEqual(expect.arrayContaining(["importa modules/security/security-utils.js", "lê tabela do ERP pelo Prisma"]));
  });
});
