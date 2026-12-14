// O HTTPS da loja (A3, PR (g), plano §3.5): os aparelhos falam com o servidor pela rede local, sempre com conexão
// segura. Os certificados daqui são descartáveis, feitos na hora.
import { generateKeyPairSync } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { get } from "node:https";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";

import express from "express";
import forge from "node-forge";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { abrirNaRede, configDaRede, hostPermitido, lerCertificado, type ConfigDaRede } from "../loja/rede.js";

const raiz = mkdtempSync(join(tmpdir(), "pdv-rede-"));
afterAll(() => rmSync(raiz, { recursive: true, force: true }));

function certificado(nome: string, { inicio = new Date("2026-01-01"), fim = new Date("2040-01-01") } = {}) {
  // A chave sai do Node: gerar em JavaScript puro estoura o tempo do teste com a máquina carregada.
  const par = generateKeyPairSync("rsa", { modulusLength: 2048, publicKeyEncoding: { type: "spki", format: "pem" }, privateKeyEncoding: { type: "pkcs8", format: "pem" } });
  const chaves = { publicKey: forge.pki.publicKeyFromPem(par.publicKey), privateKey: forge.pki.privateKeyFromPem(par.privateKey) };
  const c = forge.pki.createCertificate();
  c.publicKey = chaves.publicKey;
  c.serialNumber = "01";
  c.validity.notBefore = inicio;
  c.validity.notAfter = fim;
  c.setSubject([{ name: "commonName", value: nome }]);
  c.setIssuer(c.subject.attributes);
  c.setExtensions([{ name: "subjectAltName", altNames: [{ type: 2, value: nome }] }]);
  c.sign(chaves.privateKey, forge.md.sha256.create());
  return { cert: forge.pki.certificateToPem(c), chave: par.privateKey };
}

let bom: ReturnType<typeof certificado>;
let outro: ReturnType<typeof certificado>;
beforeAll(() => {
  bom = certificado("loja.exemplo.test");
  outro = certificado("loja.exemplo.test");
});

let n = 0;
function gravar(c: { cert: string; chave: string }): ConfigDaRede {
  const pasta = join(raiz, `c-${++n}`);
  mkdirSync(pasta, { recursive: true });
  writeFileSync(join(pasta, "certificado.pem"), c.cert);
  writeFileSync(join(pasta, "chave.pem"), c.chave);
  return { nomes: ["loja.exemplo.test"], porta: 0, certificado: join(pasta, "certificado.pem"), chave: join(pasta, "chave.pem") };
}

describe("configuração da rede", () => {
  it("sem nome, a loja atende só o próprio computador e não reclama", () => {
    expect(configDaRede({ PDV_INSTALACAO_DIR: "/loja" })).toEqual({ config: null, problema: null });
  });

  it("com o nome, usa a porta 3443 e os arquivos da pasta certificado da instalação", () => {
    const { config } = configDaRede({ PDV_HTTPS_NOME: "Loja.Exemplo.test", PDV_INSTALACAO_DIR: "/loja" });
    expect(config).toMatchObject({ nomes: ["loja.exemplo.test"], porta: 3443 });
    expect(config!.certificado.replace(/\\/g, "/")).toBe("/loja/certificado/certificado.pem");
    expect(config!.chave.replace(/\\/g, "/")).toBe("/loja/certificado/chave.pem");
  });

  it.each([
    ["nome com endereço inteiro", { PDV_HTTPS_NOME: "https://loja.test", PDV_INSTALACAO_DIR: "/loja" }],
    ["porta inválida", { PDV_HTTPS_NOME: "loja.test", PDV_HTTPS_PORTA: "70000", PDV_INSTALACAO_DIR: "/loja" }],
    ["sem onde achar o certificado", { PDV_HTTPS_NOME: "loja.test" }],
  ])("recusa %s, dizendo o que está errado", (_n, env) => {
    const lido = configDaRede(env);
    expect(lido.config).toBeNull();
    expect(lido.problema).toMatch(/PDV_HTTPS/);
  });
});

describe("nome que o aparelho usou", () => {
  it.each([
    ["loja.exemplo.test:3443", true], ["LOJA.exemplo.test:3443", true], ["loja.exemplo.test", false], ["loja.exemplo.test:80", false],
    ["192.168.0.10:3443", false], ["atacante.test:3443", false], ["", false], [undefined, false],
  ])("%s → %s", (host, esperado) => {
    expect(hostPermitido(host, ["loja.exemplo.test"], 3443)).toBe(esperado);
  });

  it("na porta 443 o navegador não manda a porta", () => {
    expect(hostPermitido("loja.exemplo.test", ["loja.exemplo.test"], 443)).toBe(true);
  });
});

describe("certificado", () => {
  const agora = new Date("2026-06-01T00:00:00Z");

  it("lê o par, diz até quando vale e não tem avisos", () => {
    const lido = lerCertificado(gravar(bom), agora);
    expect(lido.validoAte.toISOString().slice(0, 4)).toBe("2040");
    expect(lido.avisos).toEqual([]);
  });

  it("chave que não é a do certificado não abre a rede", () => {
    expect(() => lerCertificado(gravar({ cert: bom.cert, chave: outro.chave }), agora)).toThrow(/não é a deste certificado/);
  });

  it("avisa, sem parar a loja, quando venceu, está para vencer ou é de outro nome", () => {
    expect(lerCertificado(gravar(bom), new Date("2041-01-01")).avisos.join(" ")).toMatch(/venceu/);
    expect(lerCertificado(gravar(bom), new Date("2039-12-20")).avisos.join(" ")).toMatch(/vence em 12 dias/);
    expect(lerCertificado({ ...gravar(bom), nomes: ["outra.exemplo.test"] }, agora).avisos.join(" ")).toMatch(/não vale para outra\.exemplo\.test/);
  });
});

describe("servidor na rede", () => {
  const app = express();
  app.get("/api/health", (_req, res) => { res.json({ status: "ok" }); });
  const pedir = (porta: number, host: string, ca: string) =>
    new Promise<{ status: number; corpo: string; impressao: string }>((resolver, rejeitar) => {
      get({ host: "127.0.0.1", port: porta, path: "/api/health", servername: "loja.exemplo.test", ca, agent: false, headers: { host } }, (resposta) => {
        const impressao = (resposta.socket as import("node:tls").TLSSocket).getPeerCertificate().fingerprint256;
        let corpo = "";
        resposta.on("data", (p) => { corpo += p; });
        resposta.on("end", () => resolver({ status: resposta.statusCode!, corpo, impressao }));
      }).on("error", rejeitar);
    });

  it("atende por HTTPS só quem usa o nome da loja, e troca o certificado sem reiniciar", async () => {
    const config = gravar(bom);
    const avisos: string[] = [];
    const rede = await abrirNaRede(app, config, { registrar: (l) => avisos.push(l), endereco: "127.0.0.1" });
    try {
      const porta = (rede!.servidor.address() as AddressInfo).port;
      // A porta 0 do teste vira a porta sorteada: o Host tem de levar a mesma.
      const certo = await pedir(porta, `loja.exemplo.test:${porta}`, bom.cert);
      expect(certo).toMatchObject({ status: 200 });
      expect((await pedir(porta, `atacante.test:${porta}`, bom.cert)).status).toBe(421);

      writeFileSync(config.certificado, outro.cert);
      writeFileSync(config.chave, outro.chave);
      rede!.reler();
      const depois = await pedir(porta, `loja.exemplo.test:${porta}`, outro.cert);
      expect(depois.impressao).not.toBe(certo.impressao);

      // Um arquivo pela metade (renovação interrompida) não derruba o que está no ar.
      writeFileSync(config.chave, "lixo");
      rede!.reler();
      expect((await pedir(porta, `loja.exemplo.test:${porta}`, outro.cert)).status).toBe(200);
      expect(avisos.join(" ")).toMatch(/continua o certificado anterior/);
    } finally {
      rede!.fechar();
    }
  });

  it("sem certificado, não abre a rede e diz por quê, sem derrubar a loja", async () => {
    const avisos: string[] = [];
    const rede = await abrirNaRede(app, { nomes: ["loja.exemplo.test"], porta: 0, certificado: join(raiz, "nao-ha.pem"), chave: join(raiz, "nao-ha.key") }, { registrar: (l) => avisos.push(l), endereco: "127.0.0.1" });
    expect(rede).toBeNull();
    expect(avisos.join(" ")).toMatch(/só o próprio computador/);
  });
});
