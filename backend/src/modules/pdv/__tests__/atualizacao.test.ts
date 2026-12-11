// Pacote assinado da atualização (plano docs/pdv/PLANO_ATUALIZACAO.md, PR U2). Sem banco e sem rede.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterAll, describe, expect, it } from "vitest";

import { assinar, gerarChaves } from "../../../../scripts/pdv/chaves.js";
import { migrationsDaPasta, migrationsQueQuebram } from "../../../../scripts/pdv/migrations.js";
import { abrirManifesto, conferirArquivo, conferirSePodeInstalar, sha256DoArquivo, type Manifesto } from "../atualizacao/manifesto.js";
import { compararVersoes } from "../atualizacao/versoes.js";

const SENHA = "senha-de-teste-descartavel";
const chaves = gerarChaves(SENHA);
const outras = gerarChaves(SENHA);
const base = mkdtempSync(join(tmpdir(), "pdv-atualizacao-"));
afterAll(() => rmSync(base, { recursive: true, force: true }));

const manifesto: Manifesto = {
  formato: 1,
  versao: "1.2.0",
  canal: "estavel",
  publicadaEm: "2027-01-10T12:00:00.000Z",
  mudancas: ["Relatório novo"],
  arquivo: { nome: "shine-pdv-1.2.0.tar.gz", tamanho: 5, sha256: "a".repeat(64) },
  versaoMinima: "1.0.0",
  migrations: [{ nome: "20270102100000_pdv_refazer_conta", sha256: "b".repeat(64) }],
};
const bytesDe = (m: unknown) => Buffer.from(JSON.stringify(m));
const assinado = (m: unknown) => ({ bytes: bytesDe(m), assinatura: assinar(bytesDe(m), chaves.privada, SENHA) });

describe("comparar versões", () => {
  it("compara número a número, não como texto", () => {
    expect(compararVersoes("1.10.0", "1.9.0")).toBeGreaterThan(0);
    expect(compararVersoes("1.0.0", "1.0.0")).toBe(0);
    expect(compararVersoes("0.9.9", "1.0.0")).toBeLessThan(0);
  });

  it("recusa o que não é versão", () => {
    expect(() => compararVersoes("1.0", "1.0.0")).toThrow(/versão/i);
  });
});

describe("manifesto assinado", () => {
  it("abre o que foi assinado com a nossa chave", () => {
    const { bytes, assinatura } = assinado(manifesto);
    expect(abrirManifesto(bytes, assinatura, chaves.publica)).toEqual(manifesto);
  });

  it("recusa assinatura de outra chave e conteúdo alterado", () => {
    const { bytes, assinatura } = assinado(manifesto);
    expect(() => abrirManifesto(bytes, assinar(bytes, outras.privada, SENHA), chaves.publica)).toThrow(/assinatura/i);
    const trocado = bytesDe({ ...manifesto, versao: "9.0.0" });
    expect(() => abrirManifesto(trocado, assinatura, chaves.publica)).toThrow(/assinatura/i);
    expect(() => abrirManifesto(bytes, "isto não é assinatura", chaves.publica)).toThrow(/assinatura/i);
  });

  it("sem chave pública no programa, não aceita nada", () => {
    const { bytes, assinatura } = assinado(manifesto);
    expect(() => abrirManifesto(bytes, assinatura, null)).toThrow(/chave pública/i);
  });

  it("mesmo assinado, recusa nome de arquivo que sai da pasta ou não é o da versão", () => {
    for (const nome of ["../../shine-pdv-1.2.0.tar.gz", "C:\\x\\shine-pdv-1.2.0.tar.gz", "shine-pdv-1.1.0.tar.gz"]) {
      const { bytes, assinatura } = assinado({ ...manifesto, arquivo: { ...manifesto.arquivo, nome } });
      expect(() => abrirManifesto(bytes, assinatura, chaves.publica)).toThrow(/manifesto/i);
    }
  });

  it("recusa formato que este programa não conhece e manifesto grande demais", () => {
    const novo = assinado({ ...manifesto, formato: 2 });
    expect(() => abrirManifesto(novo.bytes, novo.assinatura, chaves.publica)).toThrow(/manifesto/i);
    const enorme = assinado({ ...manifesto, mudancas: ["x".repeat(600_000)] });
    expect(() => abrirManifesto(enorme.bytes, enorme.assinatura, chaves.publica)).toThrow(/grande/i);
  });

  it("a senha errada não assina, e testar senhas na chave vazada é caro (scrypt)", () => {
    expect(() => assinar(Buffer.from("x"), chaves.privada, "outra-senha-qualquer")).toThrow(/senha/i);
    const guardada = JSON.parse(chaves.privada);
    expect(guardada.scrypt.N).toBeGreaterThanOrEqual(2 ** 17);
    expect(chaves.privada).not.toContain("PRIVATE KEY");
  });
});

describe("arquivo do pacote", () => {
  const caminho = join(base, "pacote.bin");
  writeFileSync(caminho, "12345");

  it("aceita só o tamanho e o SHA-256 do manifesto", async () => {
    const certo = { ...manifesto, arquivo: { ...manifesto.arquivo, tamanho: 5, sha256: await sha256DoArquivo(caminho) } };
    await expect(conferirArquivo(caminho, certo)).resolves.toBeUndefined();
    await expect(conferirArquivo(caminho, { ...certo, arquivo: { ...certo.arquivo, tamanho: 6 } })).rejects.toThrow(/tamanho/i);
    await expect(conferirArquivo(caminho, manifesto)).rejects.toThrow(/SHA-256/);
  });
});

describe("pode instalar", () => {
  const em = (versaoInstalada: string, canal: "piloto" | "estavel" = "estavel") => () => conferirSePodeInstalar(manifesto, { versaoInstalada, canal });

  it("só versão maior que a instalada: não deixa voltar a uma antiga", () => {
    expect(em("1.1.0")).not.toThrow();
    expect(em("1.2.0")).toThrow(/instalada/i);
    expect(em("1.3.0")).toThrow(/instalada/i);
  });

  it("exige a versão mínima de partida", () => {
    expect(em("0.9.0")).toThrow(/antes/i);
  });

  it("a loja estável não recebe o piloto; a do piloto recebe os dois", () => {
    const piloto = { ...manifesto, canal: "piloto" as const };
    expect(() => conferirSePodeInstalar(piloto, { versaoInstalada: "1.1.0", canal: "estavel" })).toThrow(/piloto/i);
    expect(() => conferirSePodeInstalar(piloto, { versaoInstalada: "1.1.0", canal: "piloto" })).not.toThrow();
    expect(em("1.1.0", "piloto")).not.toThrow();
  });
});

describe("migrations de uma versão só acrescentam", () => {
  let numero = 0;
  /** Uma pasta com a migration já publicada e a que se quer avaliar. */
  function pastaCom(sql: string, nomeDaNova = "0002_nova") {
    const pasta = join(base, `mig-${(numero += 1)}`);
    for (const [nome, conteudo] of [["0001_publicada", 'CREATE TABLE "a" ("id" TEXT);'], [nomeDaNova, sql]]) {
      mkdirSync(join(pasta, nome), { recursive: true });
      writeFileSync(join(pasta, nome, "migration.sql"), conteudo);
    }
    const publicadas = migrationsDaPasta(pasta).filter((m) => m.nome === "0001_publicada");
    return { pasta, publicadas };
  }
  const quebra = (sql: string, nome?: string) => {
    const { pasta, publicadas } = pastaCom(sql, nome);
    return migrationsQueQuebram(pasta, publicadas).length > 0;
  };

  it.each([
    'DROP TABLE "a";',
    'DROP MATERIALIZED VIEW "v";',
    'DROP TRIGGER "t" ON "a";',
    'DROP FUNCTION f();',
    'DROP SEQUENCE "s";',
    'DROP INDEX "a_id_key";',
    'ALTER TABLE "a" DROP CONSTRAINT "x";',
    'ALTER TABLE "a" DROP COLUMN "id";',
    'ALTER TABLE "a" DROP "id";',
    'ALTER TABLE "a" RENAME COLUMN "id" TO "codigo";',
    'ALTER TABLE "a" ALTER COLUMN "id" TYPE INTEGER USING 1;',
    'ALTER TABLE "a" ALTER COLUMN "id" SET NOT NULL;',
    'ALTER TABLE "a" ALTER COLUMN "id" DROP DEFAULT;',
    'ALTER TABLE "a" ADD COLUMN "obrigatoria" TEXT NOT NULL;',
    'CREATE UNIQUE INDEX "u" ON "a"("id");',
    'ALTER TABLE "a" ADD CONSTRAINT "c" CHECK ("id" <> \'\');',
    'DELETE FROM "a";',
    'TRUNCATE "a";',
    '-- rotas /api/* do ERP\nDROP TABLE "a";\n/* fim */',
    "INSERT INTO \"b\" VALUES ('--'); DROP TABLE \"a\";",
  ])("pede liberação: %s", (sql) => {
    expect(quebra(sql)).toBe(true);
  });

  it.each([
    '-- DROP TABLE só no comentário\nCREATE TABLE "b" ("id" TEXT);',
    "INSERT INTO \"b\" VALUES ('DROP TABLE');",
    'ALTER TABLE "a" ADD COLUMN "opcional" TEXT, ADD COLUMN "com_padrao" INTEGER NOT NULL DEFAULT 0;',
    'CREATE TABLE "b" ("id" TEXT NOT NULL);\nCREATE UNIQUE INDEX "u" ON "b"("id");\nALTER TABLE "b" ADD CONSTRAINT "c" CHECK ("id" <> \'\');',
    'ALTER TABLE "a" ADD CONSTRAINT "fk" FOREIGN KEY ("id") REFERENCES "b"("id") ON DELETE CASCADE ON UPDATE CASCADE;',
    'CREATE INDEX "i" ON "a"("id");',
    '-- pdv-atualizacao: remocao-liberada coluna sem uso desde a 1.0.0\nALTER TABLE "a" DROP COLUMN "id";',
  ])("não pede: %s", (sql) => {
    expect(quebra(sql)).toBe(false);
  });

  it("confere a migration nova mesmo com data anterior às publicadas", () => {
    expect(quebra('DROP TABLE "a";', "0000_do_erp_com_data_antiga")).toBe(true);
  });

  it("recusa migration publicada que mudou ou sumiu; a quebra de linha do Windows não é mudança", () => {
    const { pasta, publicadas } = pastaCom("SELECT 1;");
    const arquivo = join(pasta, "0001_publicada", "migration.sql");
    writeFileSync(arquivo, 'CREATE TABLE "a" ("id" INTEGER);');
    expect(() => migrationsQueQuebram(pasta, publicadas)).toThrow(/0001_publicada/);
    expect(() => migrationsQueQuebram(pasta, [{ nome: "0000_sumiu", sha256: "c".repeat(64) }])).toThrow(/0000_sumiu/);
    writeFileSync(arquivo, "SELECT 1;\nSELECT 2;");
    const comLf = migrationsDaPasta(pasta);
    writeFileSync(arquivo, "SELECT 1;\r\nSELECT 2;");
    expect(migrationsDaPasta(pasta)).toEqual(comLf);
  });

  it("na primeira publicação não há versão anterior a proteger", () => {
    const { pasta } = pastaCom('DROP TABLE "a";');
    expect(migrationsQueQuebram(pasta, null)).toEqual([]);
  });
});
