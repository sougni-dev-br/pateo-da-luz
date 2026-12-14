// A rede real da atualização contra um servidor local: redirecionamento, limite de bytes e recusa de http.
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { criarRede } from "../atualizacao/rede.js";

let servidor: Server;
let origem: string;
const pasta = mkdtempSync(join(tmpdir(), "pdv-rede-"));

beforeAll(async () => {
  servidor = createServer((req, res) => {
    if (req.url === "/texto") res.end("olá");
    else if (req.url === "/grande") res.end("x".repeat(5000));
    else if (req.url === "/vai") { res.statusCode = 302; res.setHeader("location", "/texto"); res.end(); }
    else if (req.url === "/laco") { res.statusCode = 302; res.setHeader("location", "/laco"); res.end(); }
    else if (req.url === "/para-http") { res.statusCode = 302; res.setHeader("location", "http://127.0.0.1:1/x"); res.end(); }
    else { res.statusCode = 404; res.end(); }
  });
  await new Promise<void>((ok) => servidor.listen(0, "127.0.0.1", ok));
  origem = `http://127.0.0.1:${(servidor.address() as AddressInfo).port}`;
});
afterAll(() => { servidor.close(); rmSync(pasta, { recursive: true, force: true }); });

describe("rede da atualização", () => {
  const rede = criarRede({ exigirHttps: false });

  it("lê texto, segue redirecionamento e baixa arquivo", async () => {
    expect((await rede.texto(`${origem}/texto`, 100)).toString()).toBe("olá");
    expect((await rede.texto(`${origem}/vai`, 100)).toString()).toBe("olá");
    await rede.arquivo(`${origem}/texto`, join(pasta, "a.bin"), 100);
    expect(readFileSync(join(pasta, "a.bin"), "utf8")).toBe("olá");
  });

  it("para quando a resposta passa do limite", async () => {
    await expect(rede.texto(`${origem}/grande`, 100)).rejects.toThrow(/tamanho/);
    await expect(rede.arquivo(`${origem}/grande`, join(pasta, "b.bin"), 100)).rejects.toThrow(/tamanho/);
  });

  it("não segue redirecionamento sem fim e trata erro do servidor", async () => {
    await expect(rede.texto(`${origem}/laco`, 100)).rejects.toThrow(/Redirecionamentos/);
    await expect(rede.texto(`${origem}/nao-existe`, 100)).rejects.toThrow(/404/);
  });

  it("não escreve por cima de arquivo existente", async () => {
    await rede.arquivo(`${origem}/texto`, join(pasta, "c.bin"), 100);
    await expect(rede.arquivo(`${origem}/texto`, join(pasta, "c.bin"), 100)).rejects.toThrow();
  });

  it("recusa http por padrão, inclusive no meio de um redirecionamento", async () => {
    await expect(criarRede().texto(`${origem}/texto`, 100)).rejects.toThrow(/https/);
    // Um servidor https que manda o pedido para http: o segundo salto é recusado, sem nem tentar a conexão.
    const buscar = (async () => new Response(null, { status: 302, headers: { location: "http://exemplo.test/pacote" } })) as typeof fetch;
    await expect(criarRede({ buscar }).texto("https://versoes.exemplo.test/x", 100)).rejects.toThrow(/https/);
    // Nem para dentro da rede da loja: um IP ou nome interno não é destino de versão.
    const paraDentro = (async () => new Response(null, { status: 302, headers: { location: "https://192.168.0.10/painel" } })) as typeof fetch;
    await expect(criarRede({ buscar: paraDentro }).texto("https://versoes.exemplo.test/x", 100)).rejects.toThrow(/não é da internet/);
  });
});
