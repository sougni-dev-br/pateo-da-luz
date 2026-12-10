// Primeira instalação do servidor da loja e comando de emergência (A3, PR (c)), num banco vazio de verdade: o teste
// cria o banco "pdv_instalacao_teste", aplica as migrations, instala, pareia, cadastra as senhas, abre o turno e apaga
// o banco no fim. Só roda com PDV_TESTE_DATABASE_URL apontando para um PostgreSQL LOCAL (nunca produção).
// Dados fictícios.
import { execSync } from "node:child_process";

import express from "express";
import "express-async-errors";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, test, vi } from "vitest";

const BANCO = "pdv_instalacao_teste";
const URLS = vi.hoisted(() => {
  const url = process.env.PDV_TESTE_DATABASE_URL ?? "";
  const seguro = /\/[A-Za-z0-9_]+_teste(\?|$)/.test(url) && /@(127\.0\.0\.1|localhost)[:/]/.test(url);
  if (!seguro) return null;
  const doBanco = (nome: string) => url.replace(/\/[A-Za-z0-9_]+(\?|$)/, `/${nome}$1`);
  const instalacao = doBanco("pdv_instalacao_teste");
  process.env.DATABASE_URL = instalacao;
  return { servidor: doBanco("postgres"), instalacao };
});

import { PrismaClient } from "@prisma/client";

import { criarAppDaLoja } from "../../../loja-app.js";
import { prisma } from "../../../config/database.js";
import { usarPonte } from "../erp/ponte.js";
import { gerarCodigoDeSenha } from "../codigo-senha.service.js";
import { codigoDeEmergencia, codigoDePareamento, instalar } from "../loja/instalacao.js";
import { zerarLimitesDePareamento } from "../pareamento.limite.js";

const SENHA_A = "482915";
const SENHA_B = "730184";
const NOVA = "915370";
const GESTORES = ["Gestora Fictícia", "Gestor de Teste"];

async function noServidor(sql: string) {
  const admin = new PrismaClient({ datasources: { db: { url: URLS!.servidor } } });
  try {
    await admin.$executeRawUnsafe(sql);
  } finally {
    await admin.$disconnect();
  }
}

describe.skipIf(!URLS)("instalação da loja em banco vazio", () => {
  let app: express.Express;
  let token = "";
  let instalada: Awaited<ReturnType<typeof instalar>>;

  const aparelho = () => ({
    get: (rota: string) => request(app).get(`/api/pdv-aparelho${rota}`).set("Authorization", `Bearer ${token}`),
    post: (rota: string, corpo: object) => request(app).post(`/api/pdv-aparelho${rota}`).set("Authorization", `Bearer ${token}`).send(corpo),
  });
  const gestor = (nome: string) => instalada.gestores.find((g) => g.nome === nome)!;

  beforeAll(async () => {
    await noServidor(`DROP DATABASE IF EXISTS ${BANCO} WITH (FORCE)`);
    await noServidor(`CREATE DATABASE ${BANCO}`);
    execSync("npx prisma migrate deploy", { env: { ...process.env, DATABASE_URL: URLS!.instalacao }, stdio: "pipe" });
    app = express();
    app.use(criarAppDaLoja());
    zerarLimitesDePareamento();
  }, 240_000);

  afterAll(async () => {
    usarPonte(null);
    await prisma.$disconnect();
    await noServidor(`DROP DATABASE IF EXISTS ${BANCO} WITH (FORCE)`);
  }, 60_000);

  test("exige dois nomes diferentes, sem gravar nada", async () => {
    for (const nomes of [["Só um"], ["Igual", " igual "], ["Gestora", ""], ["A", "B", "C"]]) {
      await expect(instalar(nomes)).rejects.toThrow(/dois gestores/);
    }
    expect(await prisma.pdvPessoa.count()).toBe(0);
    expect(await prisma.pdvPapel.count()).toBe(0);
  });

  test("cria papéis, dois gestores com código, terminal e código de pareamento; não roda de novo", async () => {
    instalada = await instalar(GESTORES);
    expect(instalada.gestores.map((g) => g.nome)).toEqual(GESTORES);
    for (const g of instalada.gestores) expect(g.codigo).toMatch(/^[A-Z2-9]{4}-[A-Z2-9]{4}$/);
    expect(instalada.pareamento.codigo).toMatch(/^[A-Z2-9]{4}-[A-Z2-9]{4}$/);
    const papeis = await prisma.pdvPapel.findMany({ include: { permissoes: true }, orderBy: { nome: "asc" } });
    expect(papeis.map((p) => p.nome)).toEqual(["Administrador", "Atendente", "Caixa", "Gerente"]);
    // Só o Administrador tem tudo e o fiscal; atendente e caixa não aprovam nem administram.
    expect(papeis.filter((p) => p.tudo).map((p) => p.nome)).toEqual(["Administrador"]);
    for (const p of papeis.filter((x) => ["Atendente", "Caixa"].includes(x.nome))) {
      expect(p.permissoes.some((l) => l.aprovar || l.administrar)).toBe(false);
    }
    expect(await prisma.pdvPontoCaixa.count()).toBe(1);
    const terminal = await prisma.pdvTerminal.findFirstOrThrow();
    expect(terminal).toMatchObject({ nome: "Caixa", tipo: "CAIXA", pontoCaixaId: "ponto_caixa_principal" });
    // Nada de código em claro no banco.
    const gravado = JSON.stringify([await prisma.pdvCodigoSenha.findMany(), await prisma.pdvPareamento.findMany(), await prisma.pdvAuditoria.findMany()]);
    for (const c of [...instalada.gestores.map((g) => g.codigo), instalada.pareamento.codigo]) {
      expect(gravado).not.toContain(c);
      expect(gravado).not.toContain(c.replace("-", ""));
    }
    await expect(instalar(["Outra Pessoa", "Mais Uma"])).rejects.toThrow(/já tem gestor/);
    expect(await prisma.pdvPessoa.count()).toBe(2);
  });

  test("sem turno, a tela oferece o primeiro acesso e os dois gestores cadastram a senha", async () => {
    const pareado = await request(app).post("/api/pdv-aparelho/parear").send({ codigo: instalada.pareamento.codigo }).expect(201);
    token = pareado.body.token;
    const antes = await aparelho().get("/eu").expect(200);
    expect(antes.body.turnoAberto).toBe(false);
    expect(antes.body.gestores).toEqual([]);
    expect(antes.body.pessoas.map((p: { nome: string }) => p.nome).sort()).toEqual([...GESTORES].sort());
    expect(antes.body.pessoas.every((p: { cadastrarSenha: boolean }) => p.cadastrarSenha)).toBe(true);

    for (const [nome, senha] of [[GESTORES[0], SENHA_A], [GESTORES[1], SENHA_B]]) {
      const { pessoaId, codigo } = gestor(nome);
      await aparelho().post("/codigo-senha", { pessoaId, codigo, senha }).expect(200);
    }
    const depois = await aparelho().get("/eu").expect(200);
    expect(depois.body.pessoas).toEqual([]);
    expect(depois.body.gestores.map((g: { nome: string }) => g.nome).sort()).toEqual([...GESTORES].sort());
  });

  test("o gestor abre o turno pela gestão do aparelho", async () => {
    await request(app).post("/api/pdv-aparelho/gestao/turno/abrir")
      .set({ Authorization: `Bearer ${token}`, "X-Pdv-Gestor": gestor(GESTORES[0]).pessoaId, "X-Pdv-Gestor-Senha": SENHA_A })
      .send({ numero: 1, fundoTroco: "100.00" }).expect(201);
    expect((await aparelho().get("/eu").expect(200)).body.turnoAberto).toBe(true);
  });

  test("na loja, o gestor não gera código para quem aprova: só o comando de emergência", async () => {
    const autor = { userId: gestor(GESTORES[0]).pessoaId, ipAddress: null, userAgent: "teste" };
    await expect(gerarCodigoDeSenha(gestor(GESTORES[1]).pessoaId, autor)).rejects.toThrow(/comando de emergência/);
  });

  test("emergência: zera a senha, gera código de gestor existente e fica na trilha", async () => {
    const { pessoaId } = gestor(GESTORES[1]);
    await expect(codigoDeEmergencia("Ninguém")).rejects.toThrow(/gestor/);
    const novo = await codigoDeEmergencia("gestor de teste");
    expect(novo.pessoa).toBe(GESTORES[1]);
    expect(await prisma.pdvSenha.findUnique({ where: { pessoaId } })).toBeNull();
    await aparelho().post("/codigo-senha", { pessoaId, codigo: novo.codigo, senha: NOVA }).expect(200);
    const trilha = await prisma.pdvAuditoria.findMany({ where: { acao: "PDV_CODIGO_DE_EMERGENCIA" } });
    expect(trilha).toHaveLength(1);
    expect(await prisma.pdvEvento.count({ where: { operadorId: pessoaId, tipo: "SENHA_ZERADA" } })).toBe(1);
  });

  test("emergência não serve para quem não é gestor", async () => {
    const atendente = await prisma.pdvPapel.findUniqueOrThrow({ where: { nome: "Atendente" } });
    await prisma.pdvPessoa.create({ data: { nome: "Atendente Fictícia", papelId: atendente.id, origem: "PDV" } });
    await expect(codigoDeEmergencia("Atendente Fictícia")).rejects.toThrow(/gestor/);
  });

  test("aparelho do caixa perdido com o turno aberto: pareia outro e recupera a senha mesmo com o terminal ocupado", async () => {
    const { codigo, terminal } = await codigoDePareamento();
    expect(terminal).toBe("Caixa");
    token = (await request(app).post("/api/pdv-aparelho/parear").send({ codigo }).expect(201)).body.token;
    expect((await aparelho().get("/eu").expect(200)).body.ocupado).toBeTruthy();
    const novo = await codigoDeEmergencia(GESTORES[0]);
    await aparelho().post("/codigo-senha", { pessoaId: gestor(GESTORES[0]).pessoaId, codigo: novo.codigo, senha: SENHA_A }).expect(200);
  });

  test("emergência não apaga a senha de gestor que não vende (o código não serviria)", async () => {
    const { pessoaId } = gestor(GESTORES[0]);
    const nada = { ver: false, criar: false, editar: false, excluir: false, aprovar: false, administrar: false };
    const tudo = { ver: true, criar: true, editar: true, excluir: true, aprovar: true, administrar: true };
    await prisma.pdvPapel.update({ where: { nome: "Administrador" }, data: { tudo: false } });
    await prisma.pdvPessoaPermissao.create({ data: { pessoaId, chave: "pdv", ...nada } });
    await prisma.pdvPessoaPermissao.create({ data: { pessoaId, chave: "pdv-cadastros", ...tudo } });
    await expect(codigoDeEmergencia(GESTORES[0])).rejects.toThrow(/não vende/);
    expect(await prisma.pdvSenha.findUnique({ where: { pessoaId } })).not.toBeNull();
  });
});
