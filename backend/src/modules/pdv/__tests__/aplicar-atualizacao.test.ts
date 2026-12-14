// O botão "Atualizar agora" (plano da atualização §3, passo 3; U5): a rota só confere, deixa o pedido e chama o
// atualizador. Quem troca de versão é o atualizador (atualizador.test.ts).
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import express from "express";
import request from "supertest";
import { afterAll, beforeEach, describe, expect, it } from "vitest";

import { gravarResultado, lerPedido } from "../atualizacao/atualizador/arquivos.js";
import { avaliarCondicoes } from "../atualizacao/condicoes.js";
import type { EstadoDaAtualizacao } from "../atualizacao/procurador.js";
import { rotasDeAtualizacao } from "../atualizacao/rotas.js";
import { dispararAtualizador } from "../atualizacao/servico.js";

const raiz = mkdtempSync(join(tmpdir(), "pdv-aplicar-"));
afterAll(() => rmSync(raiz, { recursive: true, force: true }));
let n = 0;

const disponivel = { versao: "0.2.0", canal: "estavel" as const, publicadaEm: "2026-12-11T12:00:00.000Z", mudancas: ["Melhorias"], tamanho: 1024 };
const OK = avaliarCondicoes({ turnoAberto: false, notasPendentes: 0, impressoesPendentes: 0, espacoLivre: 10 ** 12, espacoNecessario: 1 });

function montar(opcoes: { aplicacao?: boolean; condicoes?: typeof OK; disponivel?: typeof disponivel | null; falharAoDisparar?: boolean } = {}) {
  const pasta = join(raiz, `pasta-${++n}`);
  mkdirSync(pasta, { recursive: true });
  const chamadas = { disparos: 0, gestor: 0 };
  const estado: EstadoDaAtualizacao = { ultimaProcura: null, ultimoErro: null, disponivel: opcoes.disponivel === undefined ? disponivel : opcoes.disponivel };
  const app = express();
  app.use(express.json());
  app.use(rotasDeAtualizacao({
    procurador: { estado: async () => estado, procurar: async () => estado } as never,
    problemaDaConfiguracao: null, versaoInstalada: "0.1.0", canal: "estavel",
    condicoes: async () => opcoes.condicoes ?? OK,
    exigirAparelho: (_rq, _rs, next) => next(),
    exigirGestor: (_rq, _rs, next) => { chamadas.gestor += 1; next(); },
    aplicacao: opcoes.aplicacao === false ? null : { pasta, agora: () => new Date("2026-12-11T15:00:00.000Z"), disparar: async () => { chamadas.disparos += 1; if (opcoes.falharAoDisparar) throw new Error("schtasks falhou: C:\\segredo"); } },
  }));
  return { loja: request(app), pasta, chamadas };
}

describe("POST /aplicar", () => {
  let c: ReturnType<typeof montar>;
  beforeEach(() => { c = montar(); });

  it("deixa o pedido da versão que o gestor viu e chama o atualizador", async () => {
    await c.loja.post("/aplicar").send({ versao: "0.2.0" }).expect(202);

    expect(c.chamadas.disparos).toBe(1);
    expect(await lerPedido(c.pasta)).toEqual({ versao: "0.2.0", pedidoEm: "2026-12-11T15:00:00.000Z" });
  });

  it("só o gestor chega aqui (a rota passa pelo exigirGestor)", async () => {
    await c.loja.post("/aplicar").send({ versao: "0.2.0" });
    expect(c.chamadas.gestor).toBe(1);
  });

  it("recusa versão diferente da disponível (o gestor precisa ver o que mudou de novo)", async () => {
    const r = await c.loja.post("/aplicar").send({ versao: "0.1.5" }).expect(409);
    expect(r.body.message).toMatch(/mudou/);
    await c.loja.post("/aplicar").send({}).expect(409);
    expect(c.chamadas.disparos).toBe(0);
    expect(existsSync(join(c.pasta, "pedido.json"))).toBe(false);
  });

  it("recusa com o motivo quando uma condição da loja não está em ordem", async () => {
    c = montar({ condicoes: avaliarCondicoes({ turnoAberto: true, notasPendentes: 0, impressoesPendentes: 3, espacoLivre: 10, espacoNecessario: 1 }) });
    const r = await c.loja.post("/aplicar").send({ versao: "0.2.0" }).expect(409);
    expect(r.body.message).toMatch(/turno de caixa precisa estar fechado.*3 comandas/);
    expect(c.chamadas.disparos).toBe(0);
  });

  it("recusa sem atualização baixada e sem atualizador instalado", async () => {
    await montar({ disponivel: null }).loja.post("/aplicar").send({ versao: "0.2.0" }).expect(409);
    const sem = montar({ aplicacao: false });
    expect((await sem.loja.post("/aplicar").send({ versao: "0.2.0" }).expect(409)).body.message).toMatch(/atualizador instalado/);
  });

  it("não aceita o segundo toque enquanto há pedido ou troca em andamento", async () => {
    await c.loja.post("/aplicar").send({ versao: "0.2.0" }).expect(202);
    expect((await c.loja.post("/aplicar").send({ versao: "0.2.0" }).expect(409)).body.message).toMatch(/em andamento/);
    expect(c.chamadas.disparos).toBe(1);

    const outra = montar();
    mkdirSync(join(outra.pasta, "estado")); writeFileSync(join(outra.pasta, "estado", "aplicando"), "{}");
    await outra.loja.post("/aplicar").send({ versao: "0.2.0" }).expect(409);
  });

  it("se não consegue chamar o atualizador, tira o pedido e não vaza o erro do sistema", async () => {
    c = montar({ falharAoDisparar: true });
    const r = await c.loja.post("/aplicar").send({ versao: "0.2.0" }).expect(502);
    expect(JSON.stringify(r.body)).not.toContain("segredo");
    expect(existsSync(join(c.pasta, "pedido.json"))).toBe(false);
  });
});

describe("painel e resultado", () => {
  it("mostra se o atualizador está ligado, se há troca em andamento e o resultado da última", async () => {
    const c = montar();
    expect((await c.loja.get("/").expect(200)).body).toMatchObject({ aplicacaoLigada: true, emAndamento: false, resultado: null });

    await c.loja.post("/aplicar").send({ versao: "0.2.0" }).expect(202);
    expect((await c.loja.get("/").expect(200)).body.emAndamento).toBe(true);

    await gravarResultado(c.pasta, { versao: "0.2.0", resultado: "voltou", motivo: "A versão nova não subiu.", em: "2026-12-11T15:10:00.000Z" });
    expect((await c.loja.get("/").expect(200)).body.resultado).toMatchObject({ resultado: "voltou", motivo: "A versão nova não subiu." });

    await c.loja.post("/resultado/dispensar").expect(200);
    expect((await c.loja.get("/").expect(200)).body.resultado).toBeNull();
  });

  it("resultado ilegível não derruba o painel", async () => {
    const c = montar();
    writeFileSync(join(c.pasta, "resultado.json"), "{ quebrado");
    expect((await c.loja.get("/").expect(200)).body.resultado).toBeNull();
  });
});

describe("chamar o atualizador", () => {
  it("só existe com um nome de tarefa válido", () => {
    expect(dispararAtualizador({})).toBeNull();
    expect(dispararAtualizador({ PDV_ATUALIZADOR_TAREFA: "ShinePDV Atualizador" })).toBeTypeOf("function");
    expect(dispararAtualizador({ PDV_ATUALIZADOR_TAREFA: "x & calc" })).toBeNull();
    expect(dispararAtualizador({ PDV_ATUALIZADOR_TAREFA: '..\\"x' })).toBeNull();
  });
});
