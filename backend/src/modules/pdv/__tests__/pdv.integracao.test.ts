// Fluxo completo do PDV contra um banco PostgreSQL LOCAL de teste (nunca produção).
// Roda só com PDV_TESTE_DATABASE_URL apontando para um banco cujo nome termina em "_teste":
//   PDV_TESTE_DATABASE_URL=postgresql://.../pdv_teste npx vitest run src/modules/pdv
// Só a sessão de login é simulada; permissões (RoleMenuPermission), PIN, transações e auditoria são reais.
import { randomUUID } from "node:crypto";

import { Prisma } from "@prisma/client";
import express from "express";
import "express-async-errors";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, test, vi } from "vitest";

const URL_TESTE = vi.hoisted(() => {
  const url = process.env.PDV_TESTE_DATABASE_URL ?? "";
  const seguro = /\/[A-Za-z0-9_]+_teste(\?|$)/.test(url) && /@(127\.0\.0\.1|localhost)[:/]/.test(url);
  if (seguro) process.env.DATABASE_URL = url;
  return seguro ? url : "";
});

vi.mock("../../security/security-utils.js", async (original) => {
  const real = await original<typeof import("../../security/security-utils.js")>();
  return { ...real, getSessionUser: vi.fn() };
});

import { prisma } from "../../../config/database.js";
import { requireMenuAccess } from "../../security/menu-permissions.js";
import { getSessionUser } from "../../security/security-utils.js";
import { pdvRouter } from "../pdv.routes.js";

const app = express();
app.use(express.json());
app.use(requireMenuAccess);
app.use("/pdv", pdvRouter);
app.use((erro: unknown, _q: express.Request, res: express.Response, _n: express.NextFunction) => {
  res.status(500).json({ message: erro instanceof Error ? erro.message : "erro" });
});

const USUARIOS = {
  gerente: { id: "pdv-teste-gerente", name: "Gerente de teste", role: "ADMIN" },
  caixa: { id: "pdv-teste-caixa", name: "Operador de caixa", role: "GESTAO_COMPLETA" },
  leitor: { id: "pdv-teste-leitor", name: "Usuário só leitura", role: "VISUALIZACAO" },
  estoque: { id: "pdv-teste-estoque", name: "Usuário do estoque", role: "ESTOQUISTA" },
} as const;
type Quem = keyof typeof USUARIOS;

const PIN = "482915";
const uid = () => randomUUID();

/** Sessão de terminal de cada pessoa, mandada no cabeçalho X-Pdv-Sessao como o PDV faz. */
const sessoes: Partial<Record<Quem, string>> = {};

function como(quem: Quem | null) {
  vi.mocked(getSessionUser).mockResolvedValue(quem ? ({ ...USUARIOS[quem], email: `${quem}@exemplo.test`, mustChangePassword: false } as never) : (null as never));
  const h = { Authorization: "Bearer x", ...(quem && sessoes[quem] ? { "X-Pdv-Sessao": sessoes[quem] } : {}) };
  return {
    get: (rota: string) => request(app).get(rota).set(h),
    post: (rota: string, corpo: object = {}) => request(app).post(rota).set(h).send(corpo),
    put: (rota: string, corpo: object) => request(app).put(rota).set(h).send(corpo),
    patch: (rota: string, corpo: object) => request(app).patch(rota).set(h).send(corpo),
  };
}

const TABELAS_PDV = [
  "PdvEvento", "PdvAjusteAuditoria", "PdvPagamento", "PdvItemModificador", "PdvItemPedido", "PdvPedido", "PdvComanda", "PdvSessao",
  "TurnoCaixaContagem", "TurnoCaixaMovimento", "TurnoCaixa", "PdvTabelaPrecoItem", "PdvTabelaPreco", "PdvModificadorOpcao",
  "PdvProduto", "PdvMesa", "PdvTerminal", "PdvSupervisorPin",
];

describe.skipIf(!URL_TESTE)("PDV: fluxo completo no banco local de teste", () => {
  const ids: Record<string, string> = {};

  beforeAll(async () => {
    // As travas do banco recusam TRUNCATE; só passam no banco "_teste" com a chave ligada nesta transação.
    await prisma.$transaction([
      prisma.$executeRawUnsafe("SET LOCAL pdv.limpeza_de_teste = 'on'"),
      prisma.$executeRawUnsafe(`TRUNCATE ${TABELAS_PDV.map((t) => `"${t}"`).join(", ")} CASCADE`),
    ]);
    await prisma.pdvConfiguracao.update({ where: { id: "unica" }, data: { taxaServicoPercentual: 10, descontoMaximoSemSupervisor: 0, vendaPorPesoAtiva: false } });
    for (const u of Object.values(USUARIOS)) {
      await prisma.user.upsert({
        where: { id: u.id }, update: { role: u.role, isActive: true },
        create: { id: u.id, name: u.name, email: `${u.id}@exemplo.test`, passwordHash: "x", role: u.role },
      });
    }
    // O operador de caixa NÃO supervisiona: ajuste individual tira a permissão.
    await prisma.userMenuPermission.deleteMany({ where: { userId: USUARIOS.caixa.id } });
    await prisma.userMenuPermission.create({
      data: { userId: USUARIOS.caixa.id, menuId: "pdv-supervisao", accessLevel: "NONE", canView: false, canCreate: false, canEdit: false, canDelete: false, canApprove: false, canAdmin: false },
    });
    const categoria = await prisma.dishCategory.create({ data: { name: `Categoria de teste ${uid().slice(0, 6)}` } });
    ids.categoria = categoria.id;
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  test("sem sessão: 401; sem permissão: 403", async () => {
    await como(null).get("/pdv/estado").expect(401);
    await como("estoque").get("/pdv/estado").expect(403);
    await como("leitor").get("/pdv/estado").expect(200);
    await como("leitor").post("/pdv/turno/abrir", { numero: 1, fundoTroco: "100" }).expect(403);
    await como("leitor").post("/pdv/cadastros/mesas", { numero: 1 }).expect(403);
  });

  test("cadastros e PIN do supervisor", async () => {
    const g = como("gerente");
    const prato = await g.post("/pdv/cadastros/produtos", { codigo: "PE01", nome: "Prato executivo", categoriaId: ids.categoria, precoBase: "25.00", atalho: "1" }).expect(201);
    const suco = await g.post("/pdv/cadastros/produtos", { codigo: "SC01", nome: "Suco natural", categoriaId: ids.categoria, precoBase: "9.50" }).expect(201);
    await g.post("/pdv/cadastros/produtos", { codigo: "PE01", nome: "Duplicado", categoriaId: ids.categoria, precoBase: "1" }).expect(409);
    ids.prato = prato.body.id;
    ids.suco = suco.body.id;
    ids.bacon = (await g.post("/pdv/cadastros/modificadores", { produtoId: ids.prato, descricao: "Bacon extra", precoAdicional: "4.00" }).expect(201)).body.id;
    ids.semCebola = (await g.post("/pdv/cadastros/modificadores", { produtoId: ids.prato, descricao: "Sem cebola" }).expect(201)).body.id;
    ids.mesa1 = (await g.post("/pdv/cadastros/mesas", { numero: 1, capacidade: 4 }).expect(201)).body.id;
    ids.mesa2 = (await g.post("/pdv/cadastros/mesas", { numero: 2 }).expect(201)).body.id;
    ids.terminal = (await g.post("/pdv/cadastros/terminais", { nome: "Caixa 1", tipo: "CAIXA" }).expect(201)).body.id;

    await g.post("/pdv/supervisao/pin", { pin: "123456" }).expect(422);
    const definido = await g.post("/pdv/supervisao/pin", { pin: PIN }).expect(200);
    expect(JSON.stringify(definido.body)).not.toContain(PIN);
    const salvo = await prisma.pdvSupervisorPin.findUnique({ where: { userId: USUARIOS.gerente.id } });
    expect(salvo?.pinHash).toMatch(/^\$2[aby]\$12\$/);
    // Quem não tem a permissão de supervisão não cadastra PIN.
    await como("caixa").post("/pdv/supervisao/pin", { pin: "730184" }).expect(403);

    const supervisores = await como("caixa").get("/pdv/supervisores").expect(200);
    expect(supervisores.body).toEqual([{ id: USUARIOS.gerente.id, nome: USUARIOS.gerente.name }]);
  });

  test("catálogo não leva custo nem vínculo com ficha ou insumo", async () => {
    const res = await como("caixa").get("/pdv/catalogo").expect(200);
    expect(res.body.produtos).toHaveLength(2);
    const texto = JSON.stringify(res.body);
    for (const proibido of ["custo", "cost", "dishId", "productId", "averageCost"]) expect(texto).not.toContain(proibido);
  });

  test("abrir turno é idempotente e só existe um turno aberto", async () => {
    const c = como("caixa");
    const a = await c.post("/pdv/turno/abrir", { numero: 1, fundoTroco: "200.00" }).expect(201);
    const b = await c.post("/pdv/turno/abrir", { numero: 1, fundoTroco: "200.00" }).expect(201);
    expect(b.body.id).toBe(a.body.id);
    await c.post("/pdv/turno/abrir", { numero: 2, fundoTroco: "0" }).expect(409);
    ids.turno = a.body.id;
    ids.sessao = (await c.post("/pdv/sessoes", { terminalId: ids.terminal }).expect(201)).body.id;
    sessoes.caixa = ids.sessao;
    const estado = await como("caixa").get("/pdv/estado").expect(200);
    expect(estado.body.turno.id).toBe(ids.turno);
    expect(estado.body.sessao.id).toBe(ids.sessao);
    // Sem o cabeçalho, o aparelho não herda sessão de outro terminal: a tela pede o terminal.
    const semCabecalho = await request(app).get("/pdv/estado").set("Authorization", "Bearer x").expect(200);
    expect(semCabecalho.body.sessao).toBeNull();
  });

  test("atender exige sessão de terminal válida e da própria pessoa", async () => {
    const semSessao = await request(app).post("/pdv/comandas").set("Authorization", "Bearer x").send({ clientId: uid(), pessoas: 1 });
    expect(semSessao.status).toBe(409);
    expect(semSessao.body.message).toMatch(/terminal/i);
    // A sessão do caixa no cabeçalho de outra pessoa: recusada.
    sessoes.gerente = ids.sessao;
    await como("gerente").post("/pdv/comandas", { clientId: uid(), pessoas: 1 }).expect(403);
    delete sessoes.gerente;
    // A mesma pessoa abre sessão no celular sem derrubar a do PC; a encerrada deixa de valer.
    ids.terminal2 = (await como("gerente").post("/pdv/cadastros/terminais", { nome: "Celular 1", tipo: "GARCOM" }).expect(201)).body.id;
    const celular = (await como("caixa").post("/pdv/sessoes", { terminalId: ids.terminal2 }).expect(201)).body.id;
    expect(await prisma.pdvSessao.count({ where: { operadorId: USUARIOS.caixa.id, fechadaEm: null } })).toBe(2);
    const estadoCelular = await request(app).get("/pdv/estado").set({ Authorization: "Bearer x", "X-Pdv-Sessao": celular }).expect(200);
    expect(estadoCelular.body.sessao.id).toBe(celular);
    // Sessão presa de outra pessoa: só quem confere o caixa vê e encerra, e com motivo.
    await como("leitor").get("/pdv/sessoes").expect(403);
    const abertas = await como("gerente").get("/pdv/sessoes").expect(200);
    expect(abertas.body.map((x: { terminal: string; operador: string }) => `${x.terminal}/${x.operador}`).sort()).toEqual(["Caixa 1/Operador de caixa", "Celular 1/Operador de caixa"]);
    await como("gerente").post(`/pdv/sessoes/${celular}/encerrar`, {}).expect(422);
    await como("gerente").post(`/pdv/sessoes/${celular}/encerrar`, { motivo: "aparelho esquecido ligado" }).expect(200);
    const encerrada = await request(app).post("/pdv/comandas").set({ Authorization: "Bearer x", "X-Pdv-Sessao": celular }).send({ clientId: uid(), pessoas: 1 });
    expect(encerrada.status).toBe(409);
    const evento = await prisma.pdvEvento.findFirst({ where: { sessaoId: celular, tipo: "SESSAO_ENCERRADA" } });
    expect(evento).toMatchObject({ operadorId: USUARIOS.gerente.id, motivo: "aparelho esquecido ligado" });
  });

  test("mesa, itens com modificador e observação, reenvio sem duplicar", async () => {
    const c = como("caixa");
    const clientComanda = uid();
    const aberta = await c.post("/pdv/comandas", { clientId: clientComanda, mesaId: ids.mesa1, pessoas: 2, sessaoId: ids.sessao }).expect(201);
    const repetida = await c.post("/pdv/comandas", { clientId: clientComanda, mesaId: ids.mesa1, pessoas: 2, sessaoId: ids.sessao }).expect(201);
    expect(repetida.body.id).toBe(aberta.body.id);
    ids.pedidoA = aberta.body.id;
    ids.comandaA = aberta.body.comanda.id;

    const itens = [
      { clientId: uid(), produtoId: ids.prato, quantidade: 2, modificadorIds: [ids.bacon, ids.semCebola], observacao: "ponto da carne: bem passado" },
      { clientId: uid(), produtoId: ids.suco, quantidade: "1" },
    ];
    await c.post(`/pdv/pedidos/${ids.pedidoA}/itens`, { itens }).expect(201);
    const repetido = await c.post(`/pdv/pedidos/${ids.pedidoA}/itens`, { itens }).expect(201);
    expect(repetido.body.itens).toHaveLength(2);
    expect(repetido.body.totais).toEqual({ subtotal: "67.50", taxaServico: "6.75", desconto: "0.00", acrescimo: "0.00", total: "74.25" });
    const prato = repetido.body.itens[0];
    expect(prato).toMatchObject({ codigo: "PE01", descricao: "Prato executivo", unidade: "UN", precoUnitario: "25.00", valorBruto: "58.00", observacao: "ponto da carne: bem passado" });
    expect(prato.modificadores.map((m: { descricao: string }) => m.descricao).sort()).toEqual(["Bacon extra", "Sem cebola"]);

    await c.post(`/pdv/pedidos/${ids.pedidoA}/itens`, { itens: [{ clientId: uid(), produtoId: ids.prato, quantidade: "1.5" }] }).expect(422);
    await c.post(`/pdv/pedidos/${ids.pedidoA}/itens`, { itens: [{ clientId: uid(), produtoId: ids.suco, quantidade: 1, modificadorIds: [ids.bacon] }] }).expect(422);
    const obs = await c.patch(`/pdv/itens/${prato.id}/observacao`, { clientId: uid(), observacao: "ao ponto" }).expect(200);
    expect(obs.body.itens[0].observacao).toBe("ao ponto");
  });

  test("transferir item, transferir mesa e juntar comandas", async () => {
    const c = como("caixa");
    const b = await c.post("/pdv/comandas", { clientId: uid(), mesaId: ids.mesa2, pessoas: 1, sessaoId: ids.sessao }).expect(201);
    const lancado = await c.post(`/pdv/pedidos/${b.body.id}/itens`, {
      itens: [{ clientId: uid(), produtoId: ids.prato, quantidade: 1 }, { clientId: uid(), produtoId: ids.suco, quantidade: 1 }],
    }).expect(201);
    const pratoB = lancado.body.itens.find((i: { codigo: string }) => i.codigo === "PE01");
    const transferido = await c.post(`/pdv/itens/${pratoB.id}/transferir`, { clientId: uid(), comandaDestinoId: ids.comandaA, motivo: "lançado na mesa errada" }).expect(200);
    expect(transferido.body.totais.subtotal).toBe("9.50");

    const mapa = await c.get("/pdv/mapa").expect(200);
    expect(mapa.body.mesas.map((m: { status: string }) => m.status)).toEqual(["OCUPADA", "OCUPADA"]);

    const juntou = await c.post(`/pdv/comandas/${ids.comandaA}/juntar`, { clientId: uid(), origemId: b.body.comanda.id, motivo: "mesas juntas" }).expect(200);
    expect(juntou.body.itens.filter((i: { status: string }) => i.status === "ATIVO")).toHaveLength(4);
    expect(juntou.body.comanda.pessoas).toBe(3);
    expect(juntou.body.totais).toMatchObject({ subtotal: "102.00", taxaServico: "10.20", total: "112.20" });
    const origem = await prisma.pdvComanda.findUnique({ where: { id: b.body.comanda.id } });
    expect(origem).toMatchObject({ status: "FECHADA", juntadaEmId: ids.comandaA });

    const mudou = await c.post(`/pdv/comandas/${ids.comandaA}/transferir`, { clientId: uid(), mesaId: ids.mesa2, motivo: "cliente pediu outra mesa" }).expect(200);
    expect(mudou.body.comanda.mesa.numero).toBe(2);
  });

  test("reenvio simultâneo com o mesmo clientId responde ok e grava um evento só", async () => {
    const clientId = uid();
    const respostas = await Promise.all([1, 2, 3].map(() => como("caixa").post(`/pdv/comandas/${ids.comandaA}/pessoas`, { clientId, pessoas: 2 })));
    expect(respostas.map((r) => r.status)).toEqual([200, 200, 200]);
    expect(await prisma.pdvEvento.count({ where: { chave: `${clientId}:evt:1` } })).toBe(1);
    const pre = uid();
    const preContas = await Promise.all([1, 2].map(() => como("caixa").post(`/pdv/pedidos/${ids.pedidoA}/pre-conta`, { clientId: pre })));
    expect(preContas.map((r) => r.status)).toEqual([200, 200]);
    expect(await prisma.pdvEvento.count({ where: { chave: `${pre}:evt:1` } })).toBe(1);
  });

  test("pré-conta divide por pessoa com os centavos nas primeiras", async () => {
    const res = await como("caixa").post(`/pdv/pedidos/${ids.pedidoA}/pre-conta`, { clientId: uid(), pessoas: 3 }).expect(200);
    expect(res.body.divisao).toEqual({ pessoas: 3, porPessoa: ["37.40", "37.40", "37.40"] });
    const quatro = await como("caixa").post(`/pdv/pedidos/${ids.pedidoA}/pre-conta`, { clientId: uid(), pessoas: 7 }).expect(200);
    expect(quatro.body.divisao.porPessoa).toEqual(["16.03", "16.03", "16.03", "16.03", "16.03", "16.03", "16.02"]);
  });

  test("desconto pede PIN de supervisor; PIN errado bloqueia depois de 5 tentativas", async () => {
    const c = como("caixa");
    const corpo = (pin?: string) => ({ clientId: uid(), tipo: "PERCENTUAL", valor: "10", motivo: "cliente frequente", ...(pin ? { autorizacao: { supervisorId: USUARIOS.gerente.id, pin } } : {}) });
    await c.post(`/pdv/pedidos/${ids.pedidoA}/desconto`, corpo()).expect(403);
    await c.post(`/pdv/pedidos/${ids.pedidoA}/desconto`, corpo("000001")).expect(403);
    const ok = await c.post(`/pdv/pedidos/${ids.pedidoA}/desconto`, corpo(PIN)).expect(200);
    expect(ok.body.totais).toMatchObject({ subtotal: "102.00", desconto: "10.20", taxaServico: "10.20", total: "102.00" });
    const ajuste = await prisma.pdvAjusteAuditoria.findFirst({ where: { pedidoId: ids.pedidoA, tipo: "DESCONTO" } });
    expect(ajuste).toMatchObject({ usuarioId: USUARIOS.caixa.id, supervisorId: USUARIOS.gerente.id });
    // A tentativa errada antes do acerto foi zerada; o PIN nunca vai para o log de auditoria.
    const logs = await prisma.$queryRaw<Array<{ n: bigint }>>`SELECT count(*) AS n FROM "AuditLog" WHERE "newValue"::text LIKE ${"%" + PIN + "%"}`;
    expect(Number(logs[0].n)).toBe(0);
  });

  test("cancelar item com PIN: enviado vira perda", async () => {
    const c = como("caixa");
    const pedido = await c.get(`/pdv/pedidos/${ids.pedidoA}`).expect(200);
    const sucos = pedido.body.itens.filter((i: { codigo: string; status: string }) => i.codigo === "SC01" && i.status === "ATIVO");
    await c.post(`/pdv/pedidos/${ids.pedidoA}/enviar`, { clientId: uid(), itemIds: [sucos[1].id] }).expect(200);
    await c.post(`/pdv/itens/${sucos[1].id}/cancelar`, { clientId: uid(), motivo: "cliente desistiu" }).expect(400);
    const autorizacao = { supervisorId: USUARIOS.gerente.id, pin: PIN };
    const clientId = uid();
    const cancelado = await c.post(`/pdv/itens/${sucos[1].id}/cancelar`, { clientId, motivo: "cliente desistiu", autorizacao }).expect(200);
    expect(cancelado.body.itens.find((i: { id: string }) => i.id === sucos[1].id).status).toBe("PERDA");
    expect(cancelado.body.totais).toMatchObject({ subtotal: "92.50", taxaServico: "9.25", desconto: "9.25", total: "92.50" });
    // Reenvio do mesmo cancelamento não cancela de novo nem pede PIN outra vez.
    await c.post(`/pdv/itens/${sucos[1].id}/cancelar`, { clientId, motivo: "cliente desistiu", autorizacao: { ...autorizacao, pin: "999990" } }).expect(200);
  });

  test("pagamento misto com troco e fechamento com rateio", async () => {
    const c = como("caixa");
    await c.post(`/pdv/pedidos/${ids.pedidoA}/pagamentos`, { clientId: uid(), forma: "CREDITO", valor: "100.00" }).expect(422);
    const credito = uid();
    await c.post(`/pdv/pedidos/${ids.pedidoA}/pagamentos`, { clientId: credito, forma: "CREDITO", valor: "50.00", bandeira: "Visa", pagadorRotulo: "Pessoa 1" }).expect(201);
    await c.post(`/pdv/pedidos/${ids.pedidoA}/pagamentos`, { clientId: credito, forma: "CREDITO", valor: "50.00" }).expect(201);
    await c.post(`/pdv/pedidos/${ids.pedidoA}/fechar`, { clientId: uid() }).expect(409);
    const pago = await c.post(`/pdv/pedidos/${ids.pedidoA}/pagamentos`, { clientId: uid(), forma: "DINHEIRO", valor: "50.00" }).expect(201);
    expect(pago.body.pagamentos.filter((p: { status: string }) => p.status === "APROVADO")).toHaveLength(2);
    expect(pago.body.situacao).toEqual({ pago: "100.00", restante: "0.00", troco: "7.50" });
    await c.post(`/pdv/pedidos/${ids.pedidoA}/pagamentos`, { clientId: uid(), forma: "DINHEIRO", valor: "1.00" }).expect(409);

    const fechado = await c.post(`/pdv/pedidos/${ids.pedidoA}/fechar`, { clientId: uid() }).expect(200);
    expect(fechado.body.status).toBe("FECHADO");
    expect(fechado.body.trocoValor).toBe("7.50");
    await c.post(`/pdv/pedidos/${ids.pedidoA}/fechar`, { clientId: uid() }).expect(200);

    const itens = await prisma.pdvItemPedido.findMany({ where: { pedidoId: ids.pedidoA, status: "ATIVO" } });
    const soma = (campo: "descontoRateado" | "taxaServicoRateada") => itens.reduce((t, i) => t.plus(i[campo]), new Prisma.Decimal(0)).toFixed(2);
    expect(soma("descontoRateado")).toBe("9.25");
    expect(soma("taxaServicoRateada")).toBe("9.25");
    const pedido = await prisma.pdvPedido.findUnique({ where: { id: ids.pedidoA }, include: { comanda: true } });
    expect(pedido).toMatchObject({ origem: "PDV_NATIVO", documentoTipo: "NAO_FISCAL", fechadoPorId: USUARIOS.caixa.id });
    expect(pedido?.comanda.status).toBe("FECHADA");
    // Conta fechada não aceita mais item.
    await c.post(`/pdv/pedidos/${ids.pedidoA}/itens`, { itens: [{ clientId: uid(), produtoId: ids.suco, quantidade: 1 }] }).expect(409);
  });

  test("CPF na nota é validado e guardado só com dígitos", async () => {
    const c = como("caixa");
    const nova = await c.post("/pdv/comandas", { clientId: uid(), pessoas: 1, sessaoId: ids.sessao }).expect(201);
    ids.pedidoBalcao = nova.body.id;
    await c.post(`/pdv/pedidos/${ids.pedidoBalcao}/consumidor`, { clientId: uid(), documento: "123.456.789-00" }).expect(422);
    const ok = await c.post(`/pdv/pedidos/${ids.pedidoBalcao}/consumidor`, { clientId: uid(), documento: "529.982.247-25" }).expect(200);
    expect(ok.body).toMatchObject({ consumidorDocumento: "52998224725", consumidorTipo: "CPF" });
    // A trilha nunca leva o documento inteiro.
    const evento = await prisma.pdvEvento.findFirst({ where: { pedidoId: ids.pedidoBalcao, tipo: "CONSUMIDOR" } });
    expect(evento?.depois).toEqual({ tipo: "CPF", final: "25" });
    expect(JSON.stringify(await prisma.pdvEvento.findMany())).not.toContain("52998224725");
  });

  test("fechar turno: recusa com conta aberta, calcula esperado e diferença", async () => {
    const c = como("caixa");
    await c.post(`/pdv/turno/${ids.turno}/movimentos`, { clientId: uid(), tipo: "SANGRIA", valor: "999.00", motivo: "teste de limite" }).expect(422);
    const sangria = uid();
    await c.post(`/pdv/turno/${ids.turno}/movimentos`, { clientId: sangria, tipo: "SANGRIA", valor: "40.00", motivo: "depósito no cofre" }).expect(201);
    await c.post(`/pdv/turno/${ids.turno}/movimentos`, { clientId: sangria, tipo: "SANGRIA", valor: "40.00", motivo: "depósito no cofre" }).expect(201);

    await c.post(`/pdv/turno/${ids.turno}/fechar`, { contagens: [{ forma: "DINHEIRO", contado: "200" }] }).expect(409);
    await c.post(`/pdv/pedidos/${ids.pedidoBalcao}/cancelar`, { clientId: uid(), motivo: "aberta por engano", autorizacao: { supervisorId: USUARIOS.gerente.id, pin: PIN } }).expect(200);

    const resumo = await c.get(`/pdv/turno/${ids.turno}/resumo`).expect(200);
    // 200 de fundo + 50 em dinheiro − 7,50 de troco − 40 de sangria
    expect(resumo.body.esperado).toEqual({ DINHEIRO: "202.50", CREDITO: "50.00" });
    await c.post(`/pdv/turno/${ids.turno}/fechar`, { contagens: [{ forma: "DINHEIRO", contado: "200.00" }] }).expect(422);
    const fechado = await c.post(`/pdv/turno/${ids.turno}/fechar`, { contagens: [{ forma: "DINHEIRO", contado: "200.00" }, { forma: "CREDITO", contado: "50.00" }] }).expect(200);
    expect(fechado.body.turno.status).toBe("FECHADO");
    expect(fechado.body.contagens).toEqual(expect.arrayContaining([
      { forma: "DINHEIRO", esperado: "202.50", contado: "200.00", diferenca: "-2.50" },
      { forma: "CREDITO", esperado: "50.00", contado: "50.00", diferenca: "0.00" },
    ]));
    const sessoesAbertas = await prisma.pdvSessao.count({ where: { turnoId: ids.turno, fechadaEm: null } });
    expect(sessoesAbertas).toBe(0);
  });

  test("todo ajuste sensível ficou auditado", async () => {
    const tipos = (await prisma.pdvAjusteAuditoria.findMany({ select: { tipo: true } })).map((a) => a.tipo).sort();
    expect(tipos).toEqual(["CANCELAMENTO_ITEM", "CANCELAMENTO_PEDIDO", "DESCONTO", "JUNCAO", "SANGRIA", "TRANSFERENCIA_ITEM", "TRANSFERENCIA_MESA"]);
  });

  test("PIN bloqueia depois de 5 erros e o bloqueio vale mesmo com o PIN certo", async () => {
    const c = como("caixa");
    await c.post("/pdv/turno/abrir", { numero: 2, fundoTroco: "0" }).expect(201);
    const sessao = (await c.post("/pdv/sessoes", { terminalId: ids.terminal }).expect(201)).body.id;
    sessoes.caixa = sessao;
    const pedido = (await como("caixa").post("/pdv/comandas", { clientId: uid(), pessoas: 1, sessaoId: sessao }).expect(201)).body.id;
    const tentar = (pin: string) => como("caixa").post(`/pdv/pedidos/${pedido}/cancelar`, { clientId: uid(), motivo: "teste de bloqueio", autorizacao: { supervisorId: USUARIOS.gerente.id, pin } });
    for (let i = 0; i < 4; i += 1) await tentar("111112").expect(403);
    await tentar("111112").expect(423);
    await tentar(PIN).expect(423);
    const registro = await prisma.pdvSupervisorPin.findUnique({ where: { userId: USUARIOS.gerente.id } });
    expect(registro?.bloqueadoAte?.getTime()).toBeGreaterThan(Date.now() + 14 * 60 * 1000);
    // Supervisor sem a permissão de supervisão é recusado mesmo com PIN válido.
    await prisma.pdvSupervisorPin.update({ where: { userId: USUARIOS.gerente.id }, data: { bloqueadoAte: null } });
    await prisma.pdvSupervisorPin.upsert({ where: { userId: USUARIOS.leitor.id }, update: {}, create: { userId: USUARIOS.leitor.id, pinHash: registro!.pinHash } });
    await como("caixa").post(`/pdv/pedidos/${pedido}/cancelar`, { clientId: uid(), motivo: "teste de permissão", autorizacao: { supervisorId: USUARIOS.leitor.id, pin: PIN } }).expect(403);
    ids.pedidoTurno2 = pedido;
  }, 30_000);

  test("ninguém aprova a própria ação: supervisor operando não usa o próprio PIN", async () => {
    sessoes.gerente = (await como("gerente").post("/pdv/sessoes", { terminalId: ids.terminal2 }).expect(201)).body.id;
    const g = como("gerente");
    await prisma.pdvSupervisorPin.update({ where: { userId: USUARIOS.gerente.id }, data: { tentativasFalhas: 0, bloqueadoAte: null } });
    const recusada = await g.post(`/pdv/pedidos/${ids.pedidoTurno2}/cancelar`, { clientId: uid(), motivo: "autoaprovação", autorizacao: { supervisorId: USUARIOS.gerente.id, pin: PIN } }).expect(403);
    expect(recusada.body.message).toMatch(/outra pessoa/i);
    // A recusa não gasta tentativa do PIN e fica registrada.
    const registro = await prisma.pdvSupervisorPin.findUnique({ where: { userId: USUARIOS.gerente.id } });
    expect(registro?.tentativasFalhas).toBe(0);
    const trilha = await prisma.auditLog.findFirst({ where: { action: "PDV_AUTOAPROVACAO_RECUSADA", userId: USUARIOS.gerente.id } });
    expect(trilha).not.toBeNull();
    // A lista de quem pode autorizar não mostra quem está operando.
    expect((await g.get("/pdv/supervisores").expect(200)).body).toEqual([]);
    const pedidoContinua = await prisma.pdvPedido.findUnique({ where: { id: ids.pedidoTurno2 }, select: { status: true } });
    expect(pedidoContinua?.status).not.toBe("CANCELADO");
  });

  test("taxa removida com PIN, acréscimo e estorno de pagamento antes de fechar", async () => {
    const c = como("caixa");
    const autorizacao = { supervisorId: USUARIOS.gerente.id, pin: PIN };
    const p = ids.pedidoTurno2;
    await c.post(`/pdv/pedidos/${p}/itens`, { itens: [{ clientId: uid(), produtoId: ids.prato, quantidade: 2 }] }).expect(201);
    await c.post(`/pdv/pedidos/${p}/taxa`, { clientId: uid(), removida: true, motivo: "cliente reclamou do atendimento" }).expect(403);
    const semTaxa = await c.post(`/pdv/pedidos/${p}/taxa`, { clientId: uid(), removida: true, motivo: "cliente reclamou do atendimento", autorizacao }).expect(200);
    expect(semTaxa.body.totais).toMatchObject({ subtotal: "50.00", taxaServico: "0.00", total: "50.00" });
    const comAcrescimo = await c.post(`/pdv/pedidos/${p}/acrescimo`, { clientId: uid(), valor: "3.90", motivo: "embalagem para viagem" }).expect(200);
    expect(comAcrescimo.body.totais.total).toBe("53.90");

    const pix = await c.post(`/pdv/pedidos/${p}/pagamentos`, { clientId: uid(), forma: "PIX_ESTATICO", valor: "53.90" }).expect(201);
    const pagamentoId = pix.body.pagamentos[0].id;
    await c.post(`/pdv/pagamentos/${pagamentoId}/estornar`, { clientId: uid(), motivo: "pix não caiu" }).expect(400);
    const estornado = await c.post(`/pdv/pagamentos/${pagamentoId}/estornar`, { clientId: uid(), motivo: "pix não caiu", autorizacao }).expect(200);
    expect(estornado.body.situacao).toMatchObject({ pago: "0.00", restante: "53.90" });
    await c.post(`/pdv/pedidos/${p}/pagamentos`, { clientId: uid(), forma: "DEBITO", valor: "53.90" }).expect(201);
    const fechado = await c.post(`/pdv/pedidos/${p}/fechar`, { clientId: uid() }).expect(200);
    expect(fechado.body.status).toBe("FECHADO");
    await c.post(`/pdv/pagamentos/${pagamentoId}/estornar`, { clientId: uid(), motivo: "depois de fechar", autorizacao }).expect(409);

    const tipos = await prisma.pdvAjusteAuditoria.findMany({ where: { pedidoId: p }, select: { tipo: true, supervisorId: true } });
    expect(tipos).toEqual(expect.arrayContaining([
      { tipo: "REMOCAO_TAXA_SERVICO", supervisorId: USUARIOS.gerente.id },
      { tipo: "ACRESCIMO", supervisorId: null },
      { tipo: "ESTORNO_PAGAMENTO", supervisorId: USUARIOS.gerente.id },
    ]));
  }, 30_000);

  test("tentativas de PIN simultâneas não passam do limite de 5", async () => {
    const c = como("caixa");
    await prisma.pdvSupervisorPin.update({ where: { userId: USUARIOS.gerente.id }, data: { tentativasFalhas: 0, bloqueadoAte: null } });
    const sessao = (await c.post("/pdv/sessoes", { terminalId: ids.terminal }).expect(201)).body.id;
    expect(sessao).toBe(sessoes.caixa);
    const pedido = (await c.post("/pdv/comandas", { clientId: uid(), pessoas: 1, sessaoId: sessao }).expect(201)).body.id;
    const respostas = await Promise.all(Array.from({ length: 12 }, () =>
      c.post(`/pdv/pedidos/${pedido}/cancelar`, { clientId: uid(), motivo: "ataque em paralelo", autorizacao: { supervisorId: USUARIOS.gerente.id, pin: "907312" } })));
    const status = respostas.map((r) => r.status);
    // Só 5 tentativas chegam ao bcrypt: 4 recusadas (403) e a 5ª bloqueia; o resto já encontra o bloqueio (423).
    expect(status.filter((x) => x === 403)).toHaveLength(4);
    expect(status.filter((x) => x === 423)).toHaveLength(8);
    const falhas = await prisma.$queryRaw<Array<{ n: bigint }>>`SELECT count(*) AS n FROM "AuditLog" WHERE "action" IN ('PDV_PIN_FALHA', 'PDV_PIN_BLOQUEADO') AND "entityId" = ${USUARIOS.gerente.id}`;
    expect(Number(falhas[0].n)).toBeGreaterThanOrEqual(5);
    await prisma.pdvSupervisorPin.update({ where: { userId: USUARIOS.gerente.id }, data: { tentativasFalhas: 0, bloqueadoAte: null } });
    ids.pedidoParalelo = pedido;
  }, 30_000);

  test("desconto aprovado não cresce sozinho quando a conta cresce", async () => {
    const g = como("gerente");
    const c = como("caixa");
    const p = ids.pedidoParalelo;
    await g.put("/pdv/cadastros/configuracao", { taxaServicoPercentual: "10", descontoMaximoSemSupervisor: "10.00", vendaPorPesoAtiva: false }).expect(200);
    const cc = como("caixa");
    await cc.post(`/pdv/pedidos/${p}/itens`, { itens: [{ clientId: uid(), produtoId: ids.suco, quantidade: 2 }] }).expect(201);
    // 50% de R$ 19,00 = R$ 9,50: abaixo do limite, sem PIN.
    const comDesconto = await cc.post(`/pdv/pedidos/${p}/desconto`, { clientId: uid(), tipo: "PERCENTUAL", valor: "50", motivo: "cortesia" }).expect(200);
    expect(comDesconto.body.totais.desconto).toBe("9.50");
    const maior = await c.post(`/pdv/pedidos/${p}/itens`, { itens: [{ clientId: uid(), produtoId: ids.prato, quantidade: 4 }] }).expect(201);
    // Sem o teto, viraria 50% de R$ 119,00 = R$ 59,50 sem ninguém autorizar.
    expect(maior.body.totais).toMatchObject({ subtotal: "119.00", desconto: "9.50" });
    expect(maior.body).toMatchObject({ descontoTipo: "VALOR", descontoInformado: "9.50" });
    await g.put("/pdv/cadastros/configuracao", { taxaServicoPercentual: "10", descontoMaximoSemSupervisor: "0.00", vendaPorPesoAtiva: false }).expect(200);
  }, 30_000);

  test("cada ação deixou evento na trilha, com quem fez, terminal e sessão, sem duplicar no reenvio", async () => {
    const eventos = await prisma.pdvEvento.findMany({ where: { pedidoId: ids.pedidoA }, orderBy: { em: "asc" } });
    const tipos = new Set(eventos.map((e) => e.tipo));
    for (const tipo of ["CONTA_ABERTA", "ITEM_LANCADO", "OBSERVACAO", "PRE_CONTA", "DESCONTO", "ENVIO_PRODUCAO", "CANCELAMENTO_ITEM", "PAGAMENTO", "CONTA_FECHADA", "TRANSFERENCIA_MESA", "JUNCAO"]) {
      expect(tipos.has(tipo as never), tipo).toBe(true);
    }
    // O reenvio da abertura e do lançamento não gerou evento a mais: 1 abertura e 4 itens (2 + 2 vindos da junção não contam aqui).
    expect(eventos.filter((e) => e.tipo === "CONTA_ABERTA")).toHaveLength(1);
    expect(eventos.filter((e) => e.tipo === "ITEM_LANCADO")).toHaveLength(2);
    expect(eventos.filter((e) => e.tipo === "PAGAMENTO")).toHaveLength(2);
    for (const e of eventos) {
      expect(e).toMatchObject({ forma: "LOGIN", terminalId: ids.terminal, sessaoId: ids.sessao, turnoId: ids.turno });
      expect([USUARIOS.caixa.id]).toContain(e.operadorId);
    }
    const desconto = eventos.find((e) => e.tipo === "DESCONTO");
    expect(desconto).toMatchObject({ operadorId: USUARIOS.caixa.id, supervisorId: USUARIOS.gerente.id, motivo: "cliente frequente" });
    // Quem fez fica também nas linhas da venda.
    const semOperador = await prisma.pdvItemPedido.count({ where: { operadorId: { not: USUARIOS.caixa.id } } });
    expect(semOperador).toBe(0);
    expect(JSON.stringify(eventos)).not.toContain(PIN);
  });

  test("o banco recusa apagar venda e reescrever a trilha", async () => {
    const recusa = /não é permitido/;
    await expect(prisma.$executeRawUnsafe(`UPDATE "PdvEvento" SET "motivo" = 'x'`)).rejects.toThrow(recusa);
    await expect(prisma.$executeRawUnsafe(`DELETE FROM "PdvEvento"`)).rejects.toThrow(recusa);
    await expect(prisma.$executeRawUnsafe(`TRUNCATE "PdvEvento" CASCADE`)).rejects.toThrow(recusa);
    await expect(prisma.$executeRawUnsafe(`UPDATE "PdvAjusteAuditoria" SET "motivo" = 'x'`)).rejects.toThrow(recusa);
    await expect(prisma.pdvPagamento.deleteMany({})).rejects.toThrow(recusa);
    await expect(prisma.pdvItemPedido.deleteMany({ where: { pedidoId: ids.pedidoA } })).rejects.toThrow(recusa);
    await expect(prisma.$executeRawUnsafe(`DELETE FROM "PdvPedido" WHERE "id" = '${ids.pedidoA}'`)).rejects.toThrow(recusa);
    expect(await prisma.pdvPedido.count({ where: { id: ids.pedidoA } })).toBe(1);
  });
});
