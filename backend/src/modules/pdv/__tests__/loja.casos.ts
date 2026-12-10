// Servidor da loja (A3, PR (a)) contra o banco: o endereço que vale é o da conexão, e certificado, CSC e emitente só
// entram pela própria máquina. Rodam DENTRO de pdv.integracao.test.ts. Dados fictícios.
import { randomUUID } from "node:crypto";

import express from "express";
import request from "supertest";
import { expect, onTestFinished, test } from "vitest";
import type { Test } from "supertest";

import { criarAppDaLoja } from "../../../loja-app.js";
import { prisma } from "../../../config/database.js";
import { usarPonte } from "../erp/ponte.js";
import { ponteErp } from "../erp/ponte-erp.js";
import { zerarLimitesDePareamento } from "../pareamento.limite.js";

type Cliente = { post: (rota: string, corpo?: object) => Test };
type Como = (quem: "gerente" | null) => Cliente;
type Contexto = { gerenteId: string; pin: string; gerarCodigo: (terminalId: string) => Promise<string> };

export function casosDoServidorDaLoja(como: Como, { gerenteId, pin, gerarCodigo }: Contexto) {
  /** A loja vista por quem está em `endereco` (o supertest sempre conecta por loopback). */
  const lojaDe = (endereco?: string) => {
    const app = express();
    app.use((req, _res, next) => {
      if (endereco) Object.defineProperty(req.socket, "remoteAddress", { value: endereco, configurable: true });
      next();
    });
    app.use(criarAppDaLoja());
    return request(app);
  };

  test("A3 (a) loja: o X-Forwarded-For do aparelho é ignorado e o segredo fiscal só entra pela própria máquina", async () => {
    // criarAppDaLoja registra a ponte vazia no processo inteiro: os casos seguintes são do ERP.
    onTestFinished(() => usarPonte(ponteErp));
    zerarLimitesDePareamento();
    const terminal = (await como("gerente").post("/pdv/cadastros/terminais", { nome: `Caixa da loja ${randomUUID().slice(0, 8)}`, tipo: "CAIXA" }).expect(201)).body.id;
    const codigo = await gerarCodigo(terminal);
    const pareado = await lojaDe("192.168.0.20").post("/api/pdv-aparelho/parear").set("X-Forwarded-For", "203.0.113.9").send({ codigo }).expect(201);
    const aparelho = await prisma.pdvAparelho.findFirstOrThrow({ where: { terminalId: terminal } });
    expect(JSON.stringify(aparelho)).toContain("192.168.0.20");
    expect(JSON.stringify(aparelho)).not.toContain("203.0.113.9");

    const gestao = (endereco: string | undefined, metodo: "post" | "put", rota: string) => lojaDe(endereco)[metodo](`/api/pdv-aparelho/gestao${rota}`)
      .set({ Authorization: `Bearer ${pareado.body.token}`, "X-Pdv-Gestor": gerenteId, "X-Pdv-Gestor-Senha": pin }).send({});
    for (const [metodo, rota] of [["post", "/fiscal/certificado"], ["put", "/fiscal/csc"], ["put", "/fiscal/emitente"]] as const) {
      const recusado = await gestao("192.168.0.20", metodo, rota).expect(403);
      expect(recusado.body.message).toMatch(/no próprio servidor/);
      // Da própria máquina a rota segue e para na validação do corpo.
      await gestao(undefined, metodo, rota).expect(400);
    }
    // O resto do fiscal continua valendo de qualquer aparelho.
    await lojaDe("192.168.0.20").get("/api/pdv-aparelho/gestao/fiscal/cadastros")
      .set({ Authorization: `Bearer ${pareado.body.token}`, "X-Pdv-Gestor": gerenteId, "X-Pdv-Gestor-Senha": pin }).expect(200);
  });
}
