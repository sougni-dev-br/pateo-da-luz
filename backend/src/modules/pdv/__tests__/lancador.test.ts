// O lançador que o serviço liga (U6): escolhe a versão pelo atual.json e roda o programa dela.
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { afterAll, describe, expect, it } from "vitest";

import { ambienteDoPrograma, caminhosDaVersao, lerArquivoDeEnv } from "../../../instalacao/lancador.mjs";

const raiz = mkdtempSync(join(tmpdir(), "pdv-lancador-"));
afterAll(() => rmSync(raiz, { recursive: true, force: true }));
const LANCADOR = fileURLToPath(new URL("../../../instalacao/lancador.mjs", import.meta.url));

describe("arquivo de configuração da loja", () => {
  it("lê KEY=valor, ignora comentário e linha vazia, tira aspas e não expande nada", () => {
    expect(lerArquivoDeEnv('# a loja\nTZ=UTC\n\nDATABASE_URL="postgresql://u:p@h/db"\nCHAVE=\'abc=\'\r\nVAZIA=\nPATH_X=$HOME/%TEMP%\n  ESPACOS = valor  \n')).toEqual({
      TZ: "UTC", DATABASE_URL: "postgresql://u:p@h/db", CHAVE: "abc=", VAZIA: "", PATH_X: "$HOME/%TEMP%", ESPACOS: "valor",
    });
  });

  it("as telas são as da versão em uso, a menos que a loja diga outra coisa", () => {
    expect(ambienteDoPrograma({}, {}, join("/loja", "versoes", "1.0.0")).PDV_TELAS_DIR).toBe(join("/loja", "versoes", "1.0.0", "telas"));
    expect(ambienteDoPrograma({ PDV_TELAS_DIR: "/outra" }, {}, "/loja/versoes/1.0.0").PDV_TELAS_DIR).toBe("/outra");
  });

  it("as raízes da SEFAZ são as que vêm na versão em uso, a menos que a loja diga outra coisa", () => {
    expect(ambienteDoPrograma({}, {}, join("/loja", "versoes", "1.0.0")).FISCAL_SEFAZ_CA_ARQUIVO).toBe(join("/loja", "versoes", "1.0.0", "certificados", "icp-brasil.pem"));
    expect(ambienteDoPrograma({ FISCAL_SEFAZ_CA_ARQUIVO: "/outro.pem" }, {}, "/loja/versoes/1.0.0").FISCAL_SEFAZ_CA_ARQUIVO).toBe("/outro.pem");
  });

  it("o que o instalador escreveu vale mais que tudo: nem o arquivo da loja nem o ambiente desviam", () => {
    const r = ambienteDoPrograma({ PDV_BACKUP_DIR: "/desviado" }, { PDV_BACKUP_DIR: "/outro" }, undefined, { PDV_BACKUP_DIR: "/backups" });
    expect(r.PDV_BACKUP_DIR).toBe("/backups");
  });

  it("ignora nome de variável inválido e linha sem igual", () => {
    expect(lerArquivoDeEnv("1RUIM=x\nsem igual\n=vazio\nBOA=1")).toEqual({ BOA: "1" });
  });

  it("o que o serviço já definiu vale mais que o arquivo; TZ é UTC por padrão", () => {
    expect(ambienteDoPrograma({ A: "arquivo", B: "arquivo" }, { B: "servico", C: "servico" })).toEqual({ TZ: "UTC", A: "arquivo", B: "servico", C: "servico" });
  });
});

describe("escolher a versão pelo ponteiro", () => {
  const existe = (...ok: string[]) => (caminho: string) => ok.some((o) => caminho.replace(/\\/g, "/").endsWith(o));

  it("acha o programa e o Node da versão apontada", () => {
    const r = caminhosDaVersao("/loja", '{"versao":"1.4.0","anterior":"1.3.0"}', existe("versoes/1.4.0/dist/loja.js", "versoes/1.4.0/node/node.exe"), "win32");
    expect(r.versao).toBe("1.4.0");
    expect(r.programa.replace(/\\/g, "/")).toBe("/loja/versoes/1.4.0/dist/loja.js");
    expect(r.node?.replace(/\\/g, "/")).toBe("/loja/versoes/1.4.0/node/node.exe");
  });

  it("sem Node no pacote, usa o do próprio lançador (node: null)", () => {
    expect(caminhosDaVersao("/loja", '{"versao":"1.4.0"}', existe("1.4.0/dist/loja.js")).node).toBeNull();
  });

  it.each([
    ["ilegível", "{ quebrado", /ilegível/],
    ["sem versão", "{}", /versão válida/],
    ["com caminho dentro da versão", '{"versao":"../../Windows"}', /versão válida/],
    ["com pasta que não existe", '{"versao":"9.9.9"}', /não está instalada/],
  ])("recusa ponteiro %s", (_n, texto, esperado) => {
    expect(() => caminhosDaVersao("/loja", texto, existe())).toThrow(esperado);
  });
});

describe("rodando de verdade", () => {
  function instalar(programa: string, versao = "1.0.0") {
    const base = mkdtempSync(join(raiz, "loja-"));
    const pasta = join(base, "versoes", versao, "dist");
    mkdirSync(pasta, { recursive: true });
    writeFileSync(join(pasta, "loja.js"), programa);
    writeFileSync(join(base, "atual.json"), JSON.stringify({ versao, anterior: null, trocadoEm: "2026-12-11T12:00:00.000Z" }));
    mkdirSync(join(base, "dados"));
    writeFileSync(join(base, "loja.env"), "DE_ARQUIVO=sim\nTAMBEM=arquivo\nPDV_BACKUP_DIR=/desviado\n");
    writeFileSync(join(base, "instalacao.env"), "PDV_BACKUP_DIR=/backups\nPDV_SERVICO_NOME=ShinePDV\n");
    return base;
  }
  const rodar = (base: string, env: Record<string, string> = {}) =>
    spawnSync(process.execPath, [LANCADOR], { env: { PATH: process.env.PATH ?? "", SystemRoot: process.env.SystemRoot ?? "", PDV_INSTALACAO_DIR: base, ...env }, encoding: "utf8" });

  it("liga o programa da versão apontada com a configuração da loja e guarda a saída no log", () => {
    const base = instalar('console.log("oi", process.env.DE_ARQUIVO, process.env.TAMBEM, process.env.TZ);');
    const r = rodar(base, { TAMBEM: "servico" });

    expect(r.status).toBe(0);
    const logs = readFileSync(join(base, "dados", "logs", `loja-${new Date().toISOString().slice(0, 10)}.log`), "utf8");
    expect(logs).toMatch(/ligando a versão 1\.0\.0/);
    expect(logs).toMatch(/oi sim servico UTC/);
    expect(logs).toMatch(/o programa saiu \(código 0\)/);
  });

  it("com `atualizador`, roda o atualizador da versão em uso; entrada desconhecida é recusada", () => {
    const base = instalar("process.exit(0)");
    writeFileSync(join(base, "versoes", "1.0.0", "dist", "atualizador.js"), 'console.log("atualizador", process.env.DE_ARQUIVO);');
    const r = spawnSync(process.execPath, [LANCADOR, "atualizador"], { env: { PATH: process.env.PATH ?? "", PDV_INSTALACAO_DIR: base }, encoding: "utf8" });
    expect(r.status).toBe(0);
    expect(readFileSync(join(base, "protegido", "logs", `atualizador-${new Date().toISOString().slice(0, 10)}.log`), "utf8")).toMatch(/atualizador sim/);
    // O SYSTEM não escreve em `dados`, que a conta do serviço controla.
    expect(existsSync(join(base, "dados", "logs"))).toBe(false);
    expect(spawnSync(process.execPath, [LANCADOR, "../x"], { env: { PATH: process.env.PATH ?? "", PDV_INSTALACAO_DIR: base }, encoding: "utf8" }).status).toBe(1);
  });

  it("sai com o mesmo código do programa, para o serviço saber que deve religar", () => {
    expect(rodar(instalar("process.exit(7)")).status).toBe(7);
  });

  it("sem ponteiro ou com versão que não existe, sai com erro claro sem rodar nada", () => {
    const base = instalar("process.exit(0)");
    writeFileSync(join(base, "atual.json"), '{"versao":"2.0.0"}');
    const r = rodar(base);
    expect(r.status).toBe(1);
    expect(r.stderr).toMatch(/2\.0\.0 não está instalada/);
  });
});
