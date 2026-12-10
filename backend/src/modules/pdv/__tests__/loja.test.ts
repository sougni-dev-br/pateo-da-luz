// Servidor da loja (A3, PR (a)): o que o programa carrega, o ambiente que ele exige e de onde vem quem chama.
// Sem banco. As rotas contra o banco estão em loja.casos.ts, dentro do teste de integração.
import { existsSync, readFileSync } from "node:fs";
import { dirname, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

import request from "supertest";
import { afterAll, describe, expect, it } from "vitest";

import { criarAppDaLoja } from "../../../loja-app.js";
import { ponte, usarPonte } from "../erp/ponte.js";
import { ponteErp } from "../erp/ponte-erp.js";
import { ponteVazia } from "../erp/ponte-vazia.js";
import { problemasDoAmbiente } from "../loja/ambiente.js";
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
    FISCAL_CHAVE_MESTRA: Buffer.alloc(32, 1).toString("base64"), FISCAL_SEFAZ_CA_ARQUIVO: "icp.pem", PDV_IMPRESSAO_REDE: "1",
  };
  const conferir = (env: Record<string, string | undefined>, minutosDoFuso = 0, existe = true) => problemasDoAmbiente(env, minutosDoFuso, () => existe);

  it("completo: nada a reclamar", () => {
    expect(conferir(bom)).toEqual([]);
  });

  it("sem banco ou fora de UTC, não sobe nem em desenvolvimento", () => {
    expect(conferir({ ...bom, DATABASE_URL: "" }).join()).toMatch(/DATABASE_URL/);
    expect(conferir(bom, 180).join()).toMatch(/TZ=UTC/);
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
