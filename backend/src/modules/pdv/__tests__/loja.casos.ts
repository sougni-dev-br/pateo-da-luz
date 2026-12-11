// Servidor da loja (A3, PR (a)) contra o banco: o endereço que vale é o da conexão, e certificado, CSC e emitente só
// entram pela própria máquina. Rodam DENTRO de pdv.integracao.test.ts. Dados fictícios.
import { randomUUID } from "node:crypto";
import { tmpdir } from "node:os";

import express from "express";
import request from "supertest";
import { expect, onTestFinished, test } from "vitest";
import type { Test } from "supertest";

import { criarAppDaLoja } from "../../../loja-app.js";
import { prisma } from "../../../config/database.js";
import { exigirGestor } from "../atualizacao/servico.js";
import { exigirAparelho } from "../pdv.acesso.js";
import { rotasDeAtualizacao } from "../atualizacao/rotas.js";
import { lerCondicoesDaLoja } from "../atualizacao/condicoes-da-loja.js";
import type { EstadoDaAtualizacao } from "../atualizacao/procurador.js";
import { usarPonte } from "../erp/ponte.js";
import { ponteErp } from "../erp/ponte-erp.js";
import { zerarLimitesDePareamento } from "../pareamento.limite.js";

type Cliente = { post: (rota: string, corpo?: object) => Test };
type Como = (quem: "gerente" | null) => Cliente;
type Contexto = { gerenteId: string; pin: string; caixaId: string; senhaCaixa: string; gerarCodigo: (terminalId: string) => Promise<string> };

export function casosDoServidorDaLoja(como: Como, { gerenteId, pin, caixaId, senhaCaixa, gerarCodigo }: Contexto) {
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

  test("U3 atualização: o aviso é do aparelho; o painel e o botão só do gestor, com o estado e as condições da loja", async () => {
    onTestFinished(() => usarPonte(ponteErp));
    zerarLimitesDePareamento();
    const terminal = (await como("gerente").post("/pdv/cadastros/terminais", { nome: `Caixa da atualização ${randomUUID().slice(0, 8)}`, tipo: "CAIXA" }).expect(201)).body.id;
    // O código sai do ERP: antes de criar a loja, que troca a ponte do processo.
    const codigo = await gerarCodigo(terminal);
    const { body: { token } } = await lojaDe().post("/api/pdv-aparelho/parear").send({ codigo }).expect(201);
    const disponivel = { versao: "9.9.9", canal: "estavel" as const, publicadaEm: "2027-01-10T12:00:00.000Z", mudancas: ["Relatório novo"], tamanho: 1024 };
    let estado: EstadoDaAtualizacao = { ultimaProcura: null, ultimoErro: null, disponivel };
    let procuras = 0;
    const procurador = { estado: async () => estado, procurar: async () => { procuras += 1; estado = { ...estado, ultimaProcura: "2027-01-11T09:00:00.000Z" }; return estado; } };
    const app = express();
    app.use(criarAppDaLoja({
      atualizacao: rotasDeAtualizacao({
        procurador, problemaDaConfiguracao: null, versaoInstalada: "0.1.0", canal: "estavel", exigirAparelho, exigirGestor,
        condicoes: (e) => lerCondicoesDaLoja(tmpdir(), e.disponivel!.tamanho),
      }),
    }));
    const loja = request(app);
    const aparelho = { Authorization: `Bearer ${token}` };
    const gestor = (id: string, senha: string) => ({ ...aparelho, "X-Pdv-Gestor": id, "X-Pdv-Gestor-Senha": senha });

    // Sem aparelho pareado, nada.
    await loja.get("/api/pdv-atualizacao/aviso").expect(401);
    // O aviso do aparelho não leva o que mudou nem as condições.
    expect((await loja.get("/api/pdv-atualizacao/aviso").set(aparelho).expect(200)).body).toEqual({ disponivel: true, versao: "9.9.9", obrigatoriaAte: null });
    // O painel pede nome e senha; senha errada e quem não administra os cadastros ficam de fora.
    const sem = { ver: false, criar: false, editar: false, excluir: false, aprovar: false, administrar: false };
    const antes = await prisma.pdvPessoaPermissao.findUnique({ where: { pessoaId_chave: { pessoaId: caixaId, chave: "pdv-cadastros" } } });
    onTestFinished(async () => {
      if (antes) await prisma.pdvPessoaPermissao.update({ where: { id: antes.id }, data: antes });
      else await prisma.pdvPessoaPermissao.deleteMany({ where: { pessoaId: caixaId, chave: "pdv-cadastros" } });
    });
    await prisma.pdvPessoaPermissao.upsert({ where: { pessoaId_chave: { pessoaId: caixaId, chave: "pdv-cadastros" } }, update: sem, create: { pessoaId: caixaId, chave: "pdv-cadastros", ...sem } });
    await loja.get("/api/pdv-atualizacao").set(aparelho).expect(401);
    await loja.get("/api/pdv-atualizacao").set(gestor(gerenteId, "999999")).expect(403);
    await loja.get("/api/pdv-atualizacao").set(gestor(caixaId, senhaCaixa)).expect(403);
    expect(procuras).toBe(0);
    await loja.post("/api/pdv-atualizacao/procurar").set(gestor(caixaId, senhaCaixa)).expect(403);
    expect(procuras).toBe(0);

    const painel = (await loja.get("/api/pdv-atualizacao").set(gestor(gerenteId, pin)).expect(200)).body;
    expect(painel).toMatchObject({ ativa: true, versaoInstalada: "0.1.0", canal: "estavel", disponivel: { versao: "9.9.9", mudancas: ["Relatório novo"] } });
    expect(painel.condicoes.itens.map((i: { id: string }) => i.id)).toEqual(["turno", "notas", "impressao", "disco"]);

    const depois = (await loja.post("/api/pdv-atualizacao/procurar").set(gestor(gerenteId, pin)).expect(200)).body;
    expect(procuras).toBe(1);
    expect(depois.ultimaProcura).toBe("2027-01-11T09:00:00.000Z");
    // Sem atualizador instalado nesta loja, o botão não faz nada: diz por quê. (O pedido em si: aplicar-atualizacao.test.ts.)
    await loja.post("/api/pdv-atualizacao/aplicar").set(gestor(gerenteId, pin)).send({ versao: "9.9.9" }).expect(409);
    await loja.post("/api/pdv-atualizacao/aplicar").set(aparelho).send({ versao: "9.9.9" }).expect(401);
  });
}
