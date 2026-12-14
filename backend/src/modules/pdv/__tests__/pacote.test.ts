// Montagem do pacote da loja (plano da atualização, PR U2): o que entra e o que fica de fora. Sem banco nem rede.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { rootCertificates } from "node:tls";

import { afterAll, describe, expect, it } from "vitest";

import { alcancados, certificadosDe, dependenciasDoPacote, estaDentroDeRepositorio } from "../../../../scripts/pdv/conteudo.js";

const base = mkdtempSync(join(tmpdir(), "pdv-pacote-"));
afterAll(() => rmSync(base, { recursive: true, force: true }));
const criar = (caminho: string, conteudo = "") => {
  mkdirSync(dirname(join(base, caminho)), { recursive: true });
  writeFileSync(join(base, caminho), conteudo);
};

describe("só o que a entrada da loja alcança", () => {
  criar("build/loja.js", 'import "express-async-errors";\nimport { a } from "./a.js";\nimport { readFileSync } from "node:fs";\nawait import("./tarde.js");\n');
  criar("build/a.js", 'export { b } from "./pasta/b.js";\nimport x from "@escopo/pacote/sub";\nimport "dotenv/config";\n');
  criar("build/pasta/b.js", "export const b = 1;\n");
  criar("build/tarde.js", "export {};\n");
  criar("build/erp.js", 'import "baileys";\n');

  it("segue os imports e junta os pacotes de fora", () => {
    const { arquivos, pacotes } = alcancados(join(base, "build"), ["loja.js"]);
    expect(arquivos.sort()).toEqual(["a.js", "loja.js", "pasta/b.js", "tarde.js"]);
    expect(pacotes.sort()).toEqual(["@escopo/pacote", "dotenv", "express-async-errors"]);
  });
});

describe("dependências copiadas do que foi testado", () => {
  const lock = {
    "node_modules/a": { dependencies: { b: "1" }, peerDependencies: { opcional: "1" }, peerDependenciesMeta: { opcional: { optional: true } } },
    "node_modules/a/node_modules/b": { dependencies: { c: "1" } },
    "node_modules/b": {},
    "node_modules/c": { optionalDependencies: { "so-no-linux": "1" } },
    "node_modules/fora": {},
  };

  it("resolve como o Node: primeiro a de dentro do pacote, depois a de cima", () => {
    expect(dependenciasDoPacote(lock, ["a"]).sort()).toEqual(["node_modules/a", "node_modules/a/node_modules/b", "node_modules/c"]);
  });

  it("falta de dependência obrigatória para a montagem", () => {
    expect(() => dependenciasDoPacote(lock, ["nao-existe"])).toThrow(/nao-existe/);
  });
});

describe("a chave privada não pode ficar no repositório", () => {
  it("reconhece um caminho dentro de um repositório", () => {
    criar("repo/.git", "gitdir: outro lugar");
    expect(estaDentroDeRepositorio(join(base, "repo", "sub", "chave.pem"))).toBe(true);
    expect(estaDentroDeRepositorio(join(base, "fora", "chave.pem"))).toBe(false);
  });
});

describe("só certificados públicos entram como raízes", () => {
  const bloco = rootCertificates[0];

  it("grava apenas os blocos de certificado, sem o texto em volta", () => {
    expect(certificadosDe(`anotação qualquer\n${bloco}\nresto`)).toBe(`${bloco}\n`);
  });

  it("recusa chave privada junto, arquivo sem certificado e bloco inválido", () => {
    expect(() => certificadosDe(`${bloco}\n-----BEGIN ENCRYPTED PRIVATE KEY-----\nAAAA\n-----END ENCRYPTED PRIVATE KEY-----`)).toThrow(/privada/i);
    expect(() => certificadosDe('{"formato":"shine-pdv-chave-1"}')).toThrow(/certificado/i);
    expect(() => certificadosDe("-----BEGIN CERTIFICATE-----\nAAAA\n-----END CERTIFICATE-----")).toThrow();
  });
});
