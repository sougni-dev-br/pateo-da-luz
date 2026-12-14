// Servidor da loja (A3, PR (a)): o que o programa carrega, o ambiente que ele exige e de onde vem quem chama.
// Sem banco. As rotas contra o banco estão em loja.casos.ts, dentro do teste de integração.
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

import request from "supertest";
import { afterAll, describe, expect, it } from "vitest";

import { criarAppDaLoja } from "../../../loja-app.js";
import { ponte, usarPonte } from "../erp/ponte.js";
import { ponteErp } from "../erp/ponte-erp.js";
import { ponteVazia } from "../erp/ponte-vazia.js";
import { impressaoDaLoja, problemasDoAmbiente } from "../loja/ambiente.js";
import { daPropriaMaquina } from "../loja/maquina.js";

const SRC = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");

/** Tudo o que roda a partir de um arquivo: segue os imports (menos os só de tipo) dentro de src. */
function pacoteDe(entrada: string) {
  const arquivos = new Set<string>();
  const pacotes = new Set<string>();
  const fila = [resolve(SRC, entrada)];
  while (fila.length > 0) {
    const arquivo = fila.pop()!;
    const nome = relative(SRC, arquivo).split(sep).join("/");
    if (arquivos.has(nome)) continue;
    arquivos.add(nome);
    const codigo = readFileSync(arquivo, "utf8").replace(/\b(?:import|export)\s+type\s[^;]*?from\s+["'][^"']+["'];/g, "");
    for (const m of codigo.matchAll(/(?:^\s*(?:import|export)\b[^;"']*?\bfrom\s+|^\s*import\s+|\bimport\s*\(\s*)["']([^"']+)["']/gm)) {
      const alvo = m[1];
      if (!alvo.startsWith(".")) { pacotes.add(alvo); continue; }
      const caminho = resolve(dirname(arquivo), alvo.replace(/\.js$/, ".ts"));
      if (!existsSync(caminho)) throw new Error(`${nome} importa ${alvo}, que não existe`);
      fila.push(caminho);
    }
  }
  return { arquivos: [...arquivos], pacotes: [...pacotes] };
}

afterAll(() => usarPonte(null));

describe("pacote do servidor da loja", () => {
  const { arquivos, pacotes } = pacoteDe("loja.ts");

  it("só leva o PDV, o fiscal e o que é comum: nada do ERP", () => {
    const deFora = arquivos.filter((a) => !/^(loja(-app)?\.ts$|config\/|shared\/|modules\/pdv\/|modules\/fiscal\/)/.test(a));
    expect(deFora).toEqual([]);
    expect(arquivos).not.toContain("modules/pdv/erp/ponte-erp.ts");
    expect(arquivos).toContain("modules/pdv/pdv.acesso.ts");
  });

  it("só usa pacotes do PDV (sem WhatsApp, nuvem de arquivos, planilha ou PDF)", () => {
    const permitidos = ["@prisma/client", "bcryptjs", "dotenv/config", "express", "express-async-errors", "node-forge", "qrcode", "xml-crypto", "xmllint-wasm", "zod"];
    expect(pacotes.filter((p) => !p.startsWith("node:") && !permitidos.includes(p))).toEqual([]);
  });
});

describe("pacote do comando da loja", () => {
  const { arquivos } = pacoteDe("loja-comando.ts");

  it("também não leva nada do ERP", () => {
    expect(arquivos.filter((a) => !/^(loja-comando\.ts$|config\/|shared\/|modules\/pdv\/|modules\/fiscal\/)/.test(a))).toEqual([]);
    expect(arquivos).not.toContain("modules/pdv/erp/ponte-erp.ts");
  });
});

describe("pacote do comando de backup", () => {
  const { arquivos } = pacoteDe("loja-backup.ts");

  it("também não leva nada do ERP", () => {
    expect(arquivos.filter((a) => !/^(loja-backup\.ts$|config\/|shared\/|modules\/pdv\/|modules\/fiscal\/)/.test(a))).toEqual([]);
    expect(arquivos).not.toContain("modules/pdv/erp/ponte-erp.ts");
  });
});

describe("pacote do atualizador", () => {
  const { arquivos } = pacoteDe("atualizador.ts");

  it("também não leva nada do ERP", () => {
    expect(arquivos.filter((a) => !/^(atualizador\.ts$|config\/|shared\/|modules\/pdv\/|modules\/fiscal\/)/.test(a))).toEqual([]);
    expect(arquivos).not.toContain("modules/pdv/erp/ponte-erp.ts");
  });
});

describe("ponte com o ERP sem padrão", () => {
  it("sem registro, dá erro em vez de cair calada na ponte vazia", () => {
    usarPonte(null);
    expect(() => ponte()).toThrow(/não registrada/);
  });

  it("o servidor do ERP registra a dele; o da loja, a vazia", async () => {
    usarPonte(null);
    await import("../../../app.js");
    expect(ponte()).toBe(ponteErp);
    expect(ponte().temErp).toBe(true);
    criarAppDaLoja();
    expect(ponte()).toBe(ponteVazia);
  }, 60_000);
});

describe("rotas do servidor da loja", () => {
  it("responde a saúde em /api e não tem as rotas do ERP", async () => {
    const app = criarAppDaLoja();
    expect((await request(app).get("/api/health").expect(200)).body).toMatchObject({ status: "ok", programa: "pdv-loja" });
    for (const rota of ["/api/pdv/estado", "/api/auth/login", "/pdv/estado", "/api/products"]) await request(app).get(rota).expect(404);
    await request(app).get("/api//pdv-aparelho/eu").expect(401);
  });
});

describe("telas servidas pelo programa", () => {
  // A pasta das telas fica DENTRO de outra com um arquivo de verdade: um servidor que deixasse subir o acharia.
  const base = mkdtempSync(join(tmpdir(), "pdv-telas-"));
  const pasta = join(base, "telas");
  mkdirSync(join(pasta, "assets"), { recursive: true });
  writeFileSync(join(base, "package.json"), `{ "dependencies": {} }`);
  writeFileSync(join(pasta, "loja.html"), "<!doctype html><title>PDV de teste</title>");
  writeFileSync(join(pasta, "assets", "loja-abc.js"), "console.log(1)");
  writeFileSync(join(pasta, "logo-pateo-luz.png"), "png");
  afterAll(() => rmSync(base, { recursive: true, force: true }));
  const app = () => criarAppDaLoja({ telas: pasta });

  it("a raiz e /pdv-terminal abrem a tela, sem guardar em cache e sem poder buscar nada de fora", async () => {
    for (const rota of ["/", "/pdv-terminal", "/pdv-terminal/"]) {
      const r = await request(app()).get(rota).expect(200);
      expect(r.text).toContain("PDV de teste");
      expect(r.headers["cache-control"]).toBe("no-cache");
      // A política inteira: afrouxar qualquer parte dela precisa passar por aqui.
      expect(r.headers["content-security-policy"]).toBe(
        "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; "
        + "connect-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'",
      );
      expect(r.headers["x-content-type-options"]).toBe("nosniff");
    }
  });

  it("os arquivos com nome de versão ficam em cache; o logo, não para sempre", async () => {
    const js = await request(app()).get("/assets/loja-abc.js").expect(200);
    expect(js.headers["cache-control"]).toContain("immutable");
    const logo = await request(app()).get("/logo-pateo-luz.png").expect(200);
    expect(logo.headers["cache-control"] ?? "").not.toContain("immutable");
  });

  it("o que não existe responde 404, nunca a tela nem arquivo de fora da pasta", async () => {
    for (const rota of ["/api/inexistente", "/assets/sumiu.js", "/assets", "/ficha/abc", "/..%2fpackage.json", "/%2e%2e/package.json", "/assets/..%2f..%2fpackage.json"]) {
      const r = await request(app()).get(rota);
      expect(r.status).toBe(404);
      expect(r.text).not.toContain("PDV de teste");
      expect(r.text).not.toContain("dependencies");
    }
  });

  it("sem a pasta das telas, só a API responde", async () => {
    await request(criarAppDaLoja()).get("/").expect(404);
  });
});

describe("de onde vem quem chama", () => {
  const soquete = (remoteAddress?: string, localAddress = "192.168.0.10") => ({ remoteAddress, localAddress });

  it("a própria máquina: loopback, ou o endereço do próprio servidor", () => {
    for (const remoto of ["127.0.0.1", "::1", "::ffff:127.0.0.1", "192.168.0.10", "::ffff:192.168.0.10"]) {
      expect(daPropriaMaquina(soquete(remoto))).toBe(true);
    }
  });

  it("outro aparelho da rede, ou sem endereço, não", () => {
    for (const remoto of ["192.168.0.20", "::ffff:192.168.0.20", "10.0.0.5", undefined]) expect(daPropriaMaquina(soquete(remoto))).toBe(false);
  });
});

describe("ambiente do servidor da loja", () => {
  const bom = {
    DATABASE_URL: "postgresql://x@127.0.0.1:5432/pdv", NODE_ENV: "production",
    FISCAL_CHAVE_MESTRA: Buffer.alloc(32, 1).toString("base64"), FISCAL_SEFAZ_CA_ARQUIVO: "icp.pem", PDV_IMPRESSAO_REDE: "1", PDV_TELAS_DIR: "telas",
  };
  const conferir = (env: Record<string, string | undefined>, minutosDoFuso = 0, existe = true) => problemasDoAmbiente(env, minutosDoFuso, () => existe);

  it("completo: nada a reclamar", () => {
    expect(conferir(bom)).toEqual([]);
  });

  it("a loja liga a impressão sozinha: esquecer a linha no loja.env não deixa a cozinha sem comanda", () => {
    expect(impressaoDaLoja({})).toBe("1");
  });

  it("quem desligou, ou usa a impressora simulada, continua como pediu", () => {
    expect(impressaoDaLoja({ PDV_IMPRESSAO_REDE: "0" })).toBe("0");
    expect(impressaoDaLoja({ PDV_IMPRESSORA_SIMULADA: "pasta" })).toBeUndefined();
  });

  it("sem banco ou fora de UTC, não sobe nem em desenvolvimento", () => {
    expect(conferir({ ...bom, DATABASE_URL: "" }).join()).toMatch(/DATABASE_URL/);
    expect(conferir(bom, 180).join()).toMatch(/TZ=UTC/);
  });

  it("em produção, sem as telas geradas não sobe", () => {
    expect(conferir({ ...bom, PDV_TELAS_DIR: undefined }).join()).toMatch(/PDV_TELAS_DIR/);
    expect(problemasDoAmbiente(bom, 0, (c) => !c.endsWith("loja.html")).join()).toMatch(/build:loja/);
  });

  it("em produção, chave de tamanho errado ou impressão desligada impedem a subida", () => {
    const curta = Buffer.alloc(16, 1).toString("base64");
    const problemas = conferir({ ...bom, FISCAL_CHAVE_MESTRA: curta, PDV_IMPRESSAO_REDE: undefined }).join();
    expect(problemas).toMatch(/32 bytes/);
    expect(problemas).toMatch(/PDV_IMPRESSAO_REDE=1/);
    expect(problemas).not.toContain(curta);
  });

  it("em produção exige a chave mestra e o arquivo das raízes da SEFAZ, sem mostrar valores", () => {
    const semNada = conferir({ ...bom, FISCAL_CHAVE_MESTRA: undefined, FISCAL_SEFAZ_CA_ARQUIVO: undefined }).join();
    expect(semNada).toMatch(/FISCAL_CHAVE_MESTRA/);
    expect(semNada).toMatch(/FISCAL_SEFAZ_CA_ARQUIVO/);
    expect(conferir(bom, 0, false).join()).toMatch(/não existe/);
    expect(conferir({ ...bom, NODE_ENV: "development", FISCAL_CHAVE_MESTRA: undefined, FISCAL_SEFAZ_CA_ARQUIVO: undefined })).toEqual([]);
  });
});
