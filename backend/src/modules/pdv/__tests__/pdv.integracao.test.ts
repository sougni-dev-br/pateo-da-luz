// Fluxo completo do PDV contra um banco PostgreSQL LOCAL de teste (nunca produção).
// Roda só com PDV_TESTE_DATABASE_URL apontando para um banco cujo nome termina em "_teste":
//   PDV_TESTE_DATABASE_URL=postgresql://.../pdv_teste npx vitest run src/modules/pdv
// Só a sessão de login é simulada; pessoas e papéis do PDV, PIN, transações e auditoria são reais. As pessoas e papéis
// vêm do ERP pelo script de papéis da A1 (a1/papeis.ts), o mesmo que roda antes do PR (d).
import { createHash, randomUUID } from "node:crypto";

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
import { ipDoAparelho, pdvAparelhoRouter } from "../pdv.acesso.js";
import { MAX_FALHAS_GERAL, zerarLimitesDePareamento } from "../pareamento.limite.js";
import { conferirSenha, MAX_ERROS_POR_APARELHO, MAX_TENTATIVAS } from "../senha.service.js";
import { pdvRouter } from "../pdv.routes.js";
import { dadosDoTurno } from "../resumo.texto.js";
import { casosFiscais } from "./fiscal.casos.js";
import { casosDeEmissao } from "./emissao.casos.js";
import { casosDaProducao } from "./producao.casos.js";
import { casosDePessoas, type Conta } from "./pessoas.casos.js";
import { casosDaTrilha } from "./trilha.casos.js";
import { casosDaGestaoNoAparelho } from "./gestao.casos.js";
import { casosDoServidorDaLoja } from "./loja.casos.js";
import { usarPonte } from "../erp/ponte.js";
import { ponteErp } from "../erp/ponte-erp.js";
import { aplicar, planejar } from "../a1/papeis.js";
import { casosDaDivisao } from "./divisao.casos.js";
import { casosDosModosDeVenda } from "./modos.casos.js";
import { casosDoGrupoESetorNoItem } from "./grupo-setor.casos.js";
import { casosDasPessoasNaMesa } from "./pessoas-na-mesa.casos.js";
import { casosDasMaquininhas } from "./maquininhas.casos.js";
import { casosDoFechamento } from "./fechamento.casos.js";
import { casosDosNumeros } from "./numeros.casos.js";
import { casosDeMotivosECortesia } from "./motivos-cortesia.casos.js";
import { casosDaCorrecaoDePagamento } from "./correcao-pagamento.casos.js";
import { casosDaOperacaoConfiguravel } from "./operacao.casos.js";
import { aguardarEnviosDoResumo, definirEsperaDaRetentativa, usarRemetente, type Remetente } from "../resumo.service.js";

// O app de teste faz o papel do app.ts: quem monta o servidor registra a ponte (A3).
usarPonte(ponteErp);

const app = express();
app.use(express.json());
app.use("/pdv-aparelho", pdvAparelhoRouter);
// Como no app.ts depois do F1 da A1: o /pdv decide sozinho (sessão pela ponte, permissão da pessoa do PDV).
app.use("/pdv", pdvRouter);
app.use(requireMenuAccess);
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
const SENHA_CAIXA = "730184";
const uid = () => randomUUID();

/** Sessão de terminal de cada pessoa, mandada no cabeçalho X-Pdv-Sessao como o PDV faz. */
const sessoes: Partial<Record<Quem, string>> = {};

/** Logado no ERP com uma conta qualquer (a do teste de vínculo, por exemplo). */
function comoConta(conta: Conta, { deveTrocarSenha = false } = {}) {
  vi.mocked(getSessionUser).mockResolvedValue({ ...conta, email: `${conta.id}@exemplo.test`, mustChangePassword: deveTrocarSenha } as never);
  const h = { Authorization: "Bearer x" };
  return {
    get: (rota: string) => request(app).get(rota).set(h),
    post: (rota: string, corpo: object = {}) => request(app).post(rota).set(h).send(corpo),
    put: (rota: string, corpo: object) => request(app).put(rota).set(h).send(corpo),
  };
}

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
  "PdvImpressao", "PdvEvento", "PdvAjusteAuditoria", "PdvPagamento", "PdvItemModificador", "PdvItemPedido", "PdvPedido", "PdvComanda", "PdvSessao",
  "TurnoCaixaContagem", "TurnoCaixaMovimento", "TurnoCaixa", "PdvTabelaPrecoItem", "PdvTabelaPreco", "PdvModificadorOpcao",
  "PdvProduto", "PdvAmbienteProducao", "PdvMesa", "PdvIdentificacao", "PdvPareamento", "PdvCodigoSenha", "PdvAparelho", "PdvTerminal", "PdvSenha", "PdvCaixa", "PdvPontoCaixa",
  "PdvEnvioResumo", "PdvDestinatarioResumo", "PdvPreferencias",
  "FiscalProduto", "FiscalTributoAproximado", "PdvMaquininha", "PdvCredenciadora", "FiscalCertificado", "FiscalEmitente",
  "PdvParteItem", "PdvParte", "PdvDivisao", "NotaFiscalEvento", "NotaFiscal", "FiscalLacuna", "FiscalNumeracao",
];

/** Envio do resumo simulado: guarda o que sairia e falha quando o teste pede. */
const enviados: Array<{ canal: string; destino: string; texto: string }> = [];
let falharWhatsapp = 0;
const remetenteDeTeste: Remetente = async (canal, destino, _titulo, texto) => {
  if (canal === "WHATSAPP" && falharWhatsapp > 0) {
    falharWhatsapp -= 1;
    return { status: "FALHOU", erro: "sem conexão com 5511988887777" };
  }
  enviados.push({ canal, destino, texto });
  return { status: "ENVIADO" };
};

// bcrypt custo 12 em cada senha: na suíte inteira, com outros arquivos em paralelo, 5 s não bastam.
describe.skipIf(!URL_TESTE)("PDV: fluxo completo no banco local de teste", { timeout: 30_000 }, () => {
  const ids: Record<string, string> = {};

  beforeAll(async () => {
    // As travas do banco recusam TRUNCATE; só passam no banco "_teste" com a chave ligada nesta transação.
    await prisma.$transaction([
      prisma.$executeRawUnsafe("SET LOCAL pdv.limpeza_de_teste = 'on'"),
      prisma.$executeRawUnsafe(`TRUNCATE ${TABELAS_PDV.map((t) => `"${t}"`).join(", ")} CASCADE`),
    ]);
    await prisma.pdvConfiguracao.update({ where: { id: "unica" }, data: { taxaServicoPercentual: 10, descontoMaximoSemSupervisor: 0, vendaPorPesoAtiva: false, modoCaixa: "FIXO" } });
    // O ponto que a migration cria para os dados da Fase 1: terminal novo sem ponto vai para o único ativo.
    ids.ponto = (await prisma.pdvPontoCaixa.create({ data: { nome: "Caixa principal" } })).id;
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
    // Semente das pessoas e papéis do PDV a partir do ERP, só para as contas deste teste.
    await aplicar(await planejar({ soIds: Object.values(USUARIOS).map((u) => u.id) }));
    usarRemetente(remetenteDeTeste);
    definirEsperaDaRetentativa(0);
    // Desde a contração (A1 (g)) a categoria é do próprio PDV.
    const categoria = await prisma.pdvCategoria.create({ data: { nome: `Categoria de teste ${uid().slice(0, 6)}` } });
    ids.categoria = categoria.id;
  });

  afterAll(async () => {
    await aguardarEnviosDoResumo();
    usarRemetente();
    definirEsperaDaRetentativa();
    await prisma.$disconnect();
  });

  test("sem sessão: 401; sem permissão: 403", async () => {
    await como(null).get("/pdv/estado").expect(401);
    await como("estoque").get("/pdv/estado").expect(403);
    await como("leitor").get("/pdv/estado").expect(200);
    await como("leitor").post("/pdv/turno/abrir", { numero: 1, fundoTroco: "100" }).expect(403);
    await como("leitor").post("/pdv/cadastros/mesas", { numero: 1 }).expect(403);
    await como("leitor").post("/pdv/cadastros/mesas/lote", { de: 1, ate: 5 }).expect(403);
  });

  test("cadastros e senha do PDV", async () => {
    const g = como("gerente");
    // O código é automático: o informado é ignorado e o banco dá o próximo número; atalho repetido não passa.
    const prato = await g.post("/pdv/cadastros/produtos", { codigo: "PE01", nome: "Prato executivo", categoriaId: ids.categoria, precoBase: "25.00", atalho: "pe" }).expect(201);
    const suco = await g.post("/pdv/cadastros/produtos", { nome: "Suco natural", categoriaId: ids.categoria, precoBase: "9.50" }).expect(201);
    expect(prato.body.codigo).toMatch(/^[0-9]+$/);
    expect(Number(suco.body.codigo)).toBe(Number(prato.body.codigo) + 1);
    await g.post("/pdv/cadastros/produtos", { nome: "Duplicado", categoriaId: ids.categoria, precoBase: "1", atalho: "pe" }).expect(409);
    // Atalho só com número confundiria com o código.
    await g.post("/pdv/cadastros/produtos", { nome: "Só número", categoriaId: ids.categoria, precoBase: "1", atalho: "7" }).expect(400);
    // Alterar não troca o código.
    const alterado = await g.put(`/pdv/cadastros/produtos/${suco.body.id}`, { codigo: "X9", nome: "Suco natural", categoriaId: ids.categoria, precoBase: "9.50" }).expect(200);
    expect(alterado.body.codigo).toBe(suco.body.codigo);
    ids.prato = prato.body.id;
    ids.suco = suco.body.id;
    ids.codigoPrato = prato.body.codigo;
    ids.codigoSuco = suco.body.codigo;
    ids.bacon = (await g.post("/pdv/cadastros/modificadores", { produtoId: ids.prato, descricao: "Bacon extra", precoAdicional: "4.00" }).expect(201)).body.id;
    ids.semCebola = (await g.post("/pdv/cadastros/modificadores", { produtoId: ids.prato, descricao: "Sem cebola" }).expect(201)).body.id;
    ids.mesa1 = (await g.post("/pdv/cadastros/mesas", { numero: 1, capacidade: 4 }).expect(201)).body.id;
    ids.mesa2 = (await g.post("/pdv/cadastros/mesas", { numero: 2 }).expect(201)).body.id;
    // Mesas vão de 1 a 999 (salão com mais de 300 mesas cabe).
    await g.post("/pdv/cadastros/mesas", { numero: 0 }).expect(400);
    await g.post("/pdv/cadastros/mesas", { numero: 1000 }).expect(400);
    await g.put(`/pdv/cadastros/mesas/${ids.mesa2}`, { numero: 1500 }).expect(400);
    const grande = await g.post("/pdv/cadastros/mesas", { numero: 999, ativa: false }).expect(201);
    expect(grande.body).toMatchObject({ numero: 999, ativa: false });
    await prisma.pdvMesa.delete({ where: { id: grande.body.id } });
    // Em lote: cria só as que faltam; a 1 e a 2 ficam como estão (a 1 continua com 4 lugares).
    await g.post("/pdv/cadastros/mesas/lote", { de: 5, ate: 3 }).expect(400);
    await g.post("/pdv/cadastros/mesas/lote", { de: 1, ate: 1000 }).expect(400);
    const auditadosAntes = await prisma.pdvAuditoria.count({ where: { acao: "PDV_MESAS_CRIADAS_EM_LOTE" } });
    const lote = await g.post("/pdv/cadastros/mesas/lote", { de: 1, ate: 5, capacidade: 2 }).expect(201);
    expect(lote.body).toEqual({ criadas: 3, jaExistiam: 2 });
    expect((await g.post("/pdv/cadastros/mesas/lote", { de: 1, ate: 5 }).expect(201)).body).toEqual({ criadas: 0, jaExistiam: 5 });
    const mesas = await prisma.pdvMesa.findMany({ orderBy: { numero: "asc" }, select: { numero: true, capacidade: true } });
    expect(mesas).toEqual([{ numero: 1, capacidade: 4 }, { numero: 2, capacidade: null }, { numero: 3, capacidade: 2 }, { numero: 4, capacidade: 2 }, { numero: 5, capacidade: 2 }]);
    expect(await prisma.pdvAuditoria.count({ where: { acao: "PDV_MESAS_CRIADAS_EM_LOTE" } })).toBe(auditadosAntes + 2);
    // As mesas do lote não atrapalham o resto do roteiro: ficam inativas.
    for (const n of [3, 4, 5]) {
      const m = await prisma.pdvMesa.findUniqueOrThrow({ where: { numero: n } });
      await g.put(`/pdv/cadastros/mesas/${m.id}`, { numero: n, ativa: false }).expect(200);
    }
    ids.terminal = (await g.post("/pdv/cadastros/terminais", { nome: "Caixa 1", tipo: "CAIXA" }).expect(201)).body.id;

    await g.post("/pdv/senha", { senha: "123456" }).expect(422);
    const definido = await g.post("/pdv/senha", { senha: PIN }).expect(200);
    expect(JSON.stringify(definido.body)).not.toContain(PIN);
    const salvo = await prisma.pdvSenha.findUnique({ where: { pessoaId: USUARIOS.gerente.id } });
    expect(salvo?.senhaHash).toMatch(/^\$2[aby]\$12\$/);
    // Datas (DDMMAA) também são fáceis demais.
    await g.post("/pdv/senha", { senha: "150390" }).expect(422);
    // Toda pessoa que vende tem a própria senha do PDV; quem só consulta, não.
    await como("caixa").post("/pdv/senha", { senha: SENHA_CAIXA }).expect(200);
    await como("leitor").post("/pdv/senha", { senha: "730184" }).expect(403);

    const supervisores = await como("caixa").get("/pdv/supervisores").expect(200);
    expect(supervisores.body).toEqual([{ id: USUARIOS.gerente.id, nome: USUARIOS.gerente.name }]);
  });

  // Fase 2 (a): cadastros fiscais, com os produtos criados acima.
  casosFiscais(como, ids);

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
    expect(repetido.body.totais).toEqual({ subtotal: "67.50", taxaServico: "6.75", desconto: "0.00", cortesia: "0.00", acrescimo: "0.00", total: "74.25" });
    const prato = repetido.body.itens[0];
    expect(prato).toMatchObject({ codigo: ids.codigoPrato, descricao: "Prato executivo", unidade: "UN", precoUnitario: "25.00", valorBruto: "58.00", observacao: "ponto da carne: bem passado" });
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
    const pratoB = lancado.body.itens.find((i: { codigo: string }) => i.codigo === ids.codigoPrato);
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
    const sucos = pedido.body.itens.filter((i: { codigo: string; status: string }) => i.codigo === ids.codigoSuco && i.status === "ATIVO");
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
    // Bandeira e credenciadora da nota: só no cartão; "outro" pede descrição; credenciadora desativada não serve.
    await c.post(`/pdv/pedidos/${ids.pedidoA}/pagamentos`, { clientId: uid(), forma: "DINHEIRO", valor: "1.00", bandeiraCodigo: "01" }).expect(400);
    await c.post(`/pdv/pedidos/${ids.pedidoA}/pagamentos`, { clientId: uid(), forma: "OUTRO", valor: "1.00" }).expect(400);
    await c.post(`/pdv/pedidos/${ids.pedidoA}/pagamentos`, { clientId: uid(), forma: "CREDITO", valor: "1.00", bandeiraCodigo: "88" }).expect(400);
    await c.post(`/pdv/pedidos/${ids.pedidoA}/pagamentos`, { clientId: uid(), forma: "CREDITO", valor: "1.00", credenciadoraId: ids.credenciadoraInativa }).expect(422);
    await c.post(`/pdv/pedidos/${ids.pedidoA}/pagamentos`, { clientId: credito, forma: "CREDITO", valor: "50.00", bandeiraCodigo: "01", pagadorRotulo: "Pessoa 1" }).expect(201);
    // O caixa escolhe a maquininha pelo catálogo, que traz só as ativas, a padrão primeiro e sem CNPJ.
    const { credenciadoras } = (await c.get("/pdv/catalogo").expect(200)).body;
    expect(credenciadoras).toEqual([{ id: expect.any(String), nome: "Credenciadora Fictícia B", padrao: true }]);
    // Sem credenciadora escolhida, vale a padrão; o nome da bandeira vem do código.
    expect(await prisma.pdvPagamento.findUnique({ where: { clientId: credito }, select: { bandeira: true, bandeiraCodigo: true, cnpjCredenciadora: true } }))
      .toEqual({ bandeira: "Visa", bandeiraCodigo: "01", cnpjCredenciadora: "44556677000186" });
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
    // O troco fica no pagamento em dinheiro, no caixa do ponto do terminal.
    const pagos = await prisma.pdvPagamento.findMany({ where: { pedidoId: ids.pedidoA, status: "APROVADO" }, include: { caixa: true } });
    expect(pagos.map((p) => [p.forma, p.trocoValor.toFixed(2)]).sort()).toEqual([["CREDITO", "0.00"], ["DINHEIRO", "7.50"]]);
    expect(new Set(pagos.map((p) => p.caixa.pontoCaixaId))).toEqual(new Set([ids.ponto]));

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
    expect(ok.body).toMatchObject({ consumidorFinal: "25", consumidorTipo: "CPF" });
    expect(JSON.stringify(ok.body)).not.toContain("52998224725");
    const lido = await como("caixa").get(`/pdv/pedidos/${ids.pedidoBalcao}`).expect(200);
    expect(JSON.stringify(lido.body)).not.toMatch(/52998224725|529\.?982/);
    // O banco guarda o documento inteiro: é ele que vai para a NFC-e.
    expect((await prisma.pdvPedido.findUniqueOrThrow({ where: { id: ids.pedidoBalcao } })).consumidorDocumento).toBe("52998224725");
    // A trilha nunca leva o documento inteiro.
    const evento = await prisma.pdvEvento.findFirst({ where: { pedidoId: ids.pedidoBalcao, tipo: "CONSUMIDOR" } });
    expect(evento?.depois).toEqual({ tipo: "CPF", final: "25" });
    expect(JSON.stringify(await prisma.pdvEvento.findMany())).not.toContain("52998224725");
  });

  test("caixa fixo: entrega às cegas, conferência por outra pessoa e turno fecha depois de encerrar as vendas", async () => {
    const sangria = uid();
    const mov = await como("caixa").post(`/pdv/turno/${ids.turno}/movimentos`, { clientId: sangria, tipo: "SANGRIA", valor: "40.00", motivo: "depósito no cofre" }).expect(201);
    await como("caixa").post(`/pdv/turno/${ids.turno}/movimentos`, { clientId: sangria, tipo: "SANGRIA", valor: "40.00", motivo: "depósito no cofre" }).expect(201);
    expect(mov.body).not.toHaveProperty("acimaDoEsperado");

    // Com caixa aberto, ninguém vê o esperado: nem no resumo, nem na lista de caixas.
    const resumo = await como("gerente").get(`/pdv/turno/${ids.turno}/resumo`).expect(200);
    expect(resumo.body.porForma).toBeNull();
    expect(resumo.body).toMatchObject({ valoresOcultos: false, totalVendido: expect.any(String) });
    // Quem não confere não vê total vendido nem sangrias enquanto houver caixa aberto.
    const resumoDoCaixa = await como("leitor").get(`/pdv/turno/${ids.turno}/resumo`).expect(200);
    expect(resumoDoCaixa.body).toMatchObject({ valoresOcultos: true, totalVendido: null, movimentos: [], porForma: null });
    const lista = await como("gerente").get(`/pdv/turno/${ids.turno}/caixas`).expect(200);
    expect(lista.body.caixas).toHaveLength(1);
    const caixa = lista.body.caixas[0];
    expect(caixa).toMatchObject({ status: "ABERTO", nome: "Caixa principal", fundoTroco: "200.00", conferencia: null });
    expect(JSON.stringify(lista.body)).not.toMatch(/esperado|202\.50/);

    // A gaveta do ponto não sai com o turno vendendo (prenderia as contas do salão).
    await como("caixa").post(`/pdv/turno/caixas/${caixa.id}/entregar`, { contagens: [{ forma: "DINHEIRO", contado: "200.00" }] }).expect(409);

    // Encerrar as vendas pede todas as contas fechadas; com o caixa ainda aberto, o turno vai para conferência.
    await como("caixa").post(`/pdv/turno/${ids.turno}/encerrar`, {}).expect(409);
    await como("caixa").post(`/pdv/pedidos/${ids.pedidoBalcao}/cancelar`, { clientId: uid(), motivo: "aberta por engano", autorizacao: { supervisorId: USUARIOS.gerente.id, pin: PIN } }).expect(200);
    const encerrado = await como("caixa").post(`/pdv/turno/${ids.turno}/encerrar`, {}).expect(200);
    expect(encerrado.body.turno.status).toBe("EM_CONFERENCIA");
    expect(encerrado.body.porForma).toBeNull();
    expect(await prisma.pdvSessao.count({ where: { turnoId: ids.turno, fechadaEm: null } })).toBe(0);
    // Vendas encerradas: o caixa não recebe mais movimento.
    await como("caixa").post(`/pdv/turno/${ids.turno}/movimentos`, { clientId: uid(), tipo: "SUPRIMENTO", valor: "10.00", motivo: "troco extra" }).expect(409);

    // Entrega às cegas: só o dinheiro contado; a resposta não traz esperado nem diferença.
    await como("caixa").post(`/pdv/turno/caixas/${caixa.id}/entregar`, { contagens: [{ forma: "CREDITO", contado: "50" }] }).expect(422);
    const entregue = await como("caixa").post(`/pdv/turno/caixas/${caixa.id}/entregar`, { contagens: [{ forma: "DINHEIRO", contado: "200.00" }] }).expect(200);
    expect(entregue.body).toMatchObject({ status: "ENTREGUE", conferencia: null });
    expect(JSON.stringify(entregue.body)).not.toMatch(/esperado|diferenca|202\.50/);
    // Clique repetido de quem entregou devolve o mesmo resultado.
    await como("caixa").post(`/pdv/turno/caixas/${caixa.id}/entregar`, { contagens: [{ forma: "DINHEIRO", contado: "200.00" }] }).expect(200);

    // Quem entregou não confere.
    await como("caixa").post(`/pdv/turno/caixas/${caixa.id}/conferir`, {}).expect(403);
    const paraConferir = await como("gerente").get(`/pdv/turno/${ids.turno}/caixas`).expect(200);
    // 200 de fundo + 50 em dinheiro − 7,50 de troco − 40 de sangria; o crédito não contado vale zero.
    expect(paraConferir.body.caixas[0].conferencia.contagens).toEqual(expect.arrayContaining([
      { forma: "DINHEIRO", esperado: "202.50", contado: "200.00", contadoConferencia: null, diferenca: "-2.50" },
      { forma: "CREDITO", esperado: "50.00", contado: "0.00", contadoConferencia: null, diferenca: "-50.00" },
    ]));
    await como("gerente").post(`/pdv/turno/caixas/${caixa.id}/conferir`, { recontagens: [{ forma: "CREDITO", contado: "50.00" }] }).expect(422);
    // Recontar o dinheiro com o esperado zera a diferença, mas mudou o entregue: continua exigindo justificativa.
    const semJustificar = await como("gerente").post(`/pdv/turno/caixas/${caixa.id}/conferir`, { recontagens: [{ forma: "CREDITO", contado: "50.00" }, { forma: "DINHEIRO", contado: "202.50" }] }).expect(422);
    expect(semJustificar.body.message).toMatch(/recontagem/i);
    const conferido = await como("gerente").post(`/pdv/turno/caixas/${caixa.id}/conferir`, { recontagens: [{ forma: "CREDITO", contado: "50.00" }], justificativa: "faltaram R$ 2,50 no troco" }).expect(200);
    expect(conferido.body.status).toBe("CONFERIDO");
    expect(conferido.body.conferencia.contagens).toEqual(expect.arrayContaining([
      { forma: "CREDITO", esperado: "50.00", contado: "0.00", contadoConferencia: "50.00", diferenca: "0.00" },
    ]));

    // Último caixa conferido com as vendas encerradas: o turno fecha.
    expect((await prisma.turnoCaixa.findUniqueOrThrow({ where: { id: ids.turno } })).status).toBe("FECHADO");
    const resumoFinal = await como("gerente").get(`/pdv/turno/${ids.turno}/resumo`).expect(200);
    expect(resumoFinal.body.porForma).toEqual({ vendasPorForma: { DINHEIRO: "50.00", CREDITO: "50.00" }, troco: "7.50" });
    // Sem caixa aberto, o total volta a aparecer para todos (o esperado por forma continua só para quem confere).
    const finalDoCaixa = await como("leitor").get(`/pdv/turno/${ids.turno}/resumo`).expect(200);
    expect(finalDoCaixa.body).toMatchObject({ valoresOcultos: false, porForma: null });
    expect(finalDoCaixa.body.totalVendido).not.toBeNull();
    const tipos = (await prisma.pdvEvento.findMany({ where: { turnoId: ids.turno }, select: { tipo: true } })).map((e) => e.tipo);
    for (const tipo of ["CAIXA_ABERTO", "CAIXA_ENTREGUE", "CAIXA_CONFERIDO", "VENDAS_ENCERRADAS", "TURNO_FECHADO"]) expect(tipos).toContain(tipo);
  });

  test("resumo do turno: sem destinatário fica pulado; cadastro, falha com retentativa e reenvio sem repetir", async () => {
    await aguardarEnviosDoResumo();
    const pulado = await prisma.pdvEnvioResumo.findUniqueOrThrow({ where: { chave: `turno:${ids.turno}:sem-destinatario` } });
    expect(pulado).toMatchObject({ status: "PULADO", tipo: "TURNO" });

    // Destinatários: só quem administra os cadastros do PDV.
    await como("leitor").get("/pdv/cadastros/resumo").expect(403);
    await como("gerente").post("/pdv/cadastros/resumo/destinatarios", { nome: "Gerência", canal: "WHATSAPP", destino: "1234" }).expect(400);
    await como("gerente").post("/pdv/cadastros/resumo/destinatarios", { nome: "Gerência", canal: "WHATSAPP", destino: "(11) 98888-7777", recebeTurno: false, recebeDia: false }).expect(400);
    const zap = await como("gerente").post("/pdv/cadastros/resumo/destinatarios", { nome: "Gerência", canal: "WHATSAPP", destino: "(11) 98888-7777" }).expect(201);
    expect(zap.body.destinatarios).toEqual([expect.objectContaining({ canal: "WHATSAPP", destino: "5511988887777" })]);
    await como("gerente").post("/pdv/cadastros/resumo/destinatarios", { nome: "Repetido", canal: "WHATSAPP", destino: "11988887777" }).expect(409);
    await como("gerente").post("/pdv/cadastros/resumo/destinatarios", { nome: "Ninguém", canal: "AVISO", destino: "nao-existe" }).expect(422);
    await como("gerente").post("/pdv/cadastros/resumo/destinatarios", { nome: "Gerente no ERP", canal: "AVISO", destino: USUARIOS.gerente.id }).expect(201);
    const auditoria = await prisma.auditLog.findMany({ where: { action: "PDV_DESTINATARIO_RESUMO_CRIADO" } });
    expect(JSON.stringify(auditoria)).not.toContain("988887777");

    // Reenviar é de quem confere; o WhatsApp falha duas vezes (tentativa + retentativa) e fica registrado sem o número.
    await como("leitor").post(`/pdv/turno/${ids.turno}/resumo/reenviar`, {}).expect(403);
    falharWhatsapp = 2;
    enviados.length = 0;
    const primeira = await como("gerente").post(`/pdv/turno/${ids.turno}/resumo/reenviar`, {}).expect(200);
    expect(primeira.body.turno).toEqual(expect.arrayContaining([
      expect.objectContaining({ canal: "WHATSAPP", status: "FALHOU", tentativas: 2 }),
      expect.objectContaining({ canal: "AVISO", status: "ENVIADO", tentativas: 1 }),
    ]));
    expect(JSON.stringify(primeira.body)).not.toContain("988887777");
    expect(enviados.map((e) => e.canal)).toEqual(["AVISO"]);
    // Com destinatário de verdade, o "ninguém cadastrado" sai da lista.
    expect(primeira.body.turno.every((e: { destinatario: string | null }) => e.destinatario)).toBe(true);

    // O texto: vendas, caixa com diferença, quem entregou e conferiu, justificativa; nunca CPF nem senha.
    const texto = enviados[0].texto;
    expect(texto).toMatch(/turno de \d{2}\/\d{2}\/\d{4}/);
    expect(texto).toContain("Caixa principal: esperado R$ 252,50, contado R$ 250,00, diferença -R$ 2,50");
    expect(texto).toContain(`entregou ${USUARIOS.caixa.name}, conferiu ${USUARIOS.gerente.name}`);
    expect(texto).toContain('justificativa: "faltaram R$ 2,50 no troco"');
    expect(texto).toContain("Sangrias: R$ 40,00 (1)");
    expect(texto).not.toMatch(/52998224725|529\.982|482915|730184/);

    // Reenviar de novo: só o que falhou sai; o aviso que deu certo não se repete.
    enviados.length = 0;
    const segunda = await como("gerente").post(`/pdv/turno/${ids.turno}/resumo/reenviar`, {}).expect(200);
    expect(segunda.body.turno).toEqual(expect.arrayContaining([expect.objectContaining({ canal: "WHATSAPP", status: "ENVIADO", tentativas: 3 })]));
    expect(enviados.map((e) => e.canal)).toEqual(["WHATSAPP"]);
    await como("gerente").post(`/pdv/turno/${ids.turno}/resumo/reenviar`, {}).expect(200);
    expect(enviados).toHaveLength(1);
    expect(await prisma.pdvEvento.count({ where: { turnoId: ids.turno, tipo: "RESUMO_ENVIADO" } })).toBe(4);

    // "Enviar teste" com o remetente de verdade: aviso no ERP grava a notificação; WhatsApp fica simulado fora de produção.
    usarRemetente();
    const inicioDoTeste = new Date();
    try {
      const lista = await como("gerente").get("/pdv/cadastros/resumo").expect(200);
      expect(lista.body.whatsappReal).toBe(false);
      for (const d of lista.body.destinatarios as Array<{ id: string; canal: string }>) {
        const teste = await como("gerente").post(`/pdv/cadastros/resumo/destinatarios/${d.id}/teste`, {}).expect(200);
        expect(teste.body.status).toBe(d.canal === "AVISO" ? "ENVIADO" : "SIMULADO");
      }
      expect(await prisma.notificationRecipient.count({ where: { userId: USUARIOS.gerente.id, notification: { title: "PDV · teste do resumo", createdAt: { gte: inicioDoTeste } } } })).toBe(1);
    } finally {
      usarRemetente(remetenteDeTeste);
    }
  });

  test("rastreabilidade: consulta com filtros, detalhe de caixa só para quem confere, histórico da conta e CSV", async () => {
    await como("gerente").get("/pdv/turno/rastreabilidade").expect(422);
    await como("estoque").get(`/pdv/turno/rastreabilidade?turnoId=${ids.turno}`).expect(403);
    const doGerente = await como("gerente").get(`/pdv/turno/rastreabilidade?turnoId=${ids.turno}&tipo=SANGRIA`).expect(200);
    expect(doGerente.body.eventos).toEqual([expect.objectContaining({ acao: "fez sangria", detalhe: "R$ 40,00 · depósito no cofre", operador: USUARIOS.caixa.name })]);
    const doLeitor = await como("leitor").get(`/pdv/turno/rastreabilidade?turnoId=${ids.turno}&tipo=SANGRIA`).expect(200);
    expect(doLeitor.body.eventos[0].detalhe).toBe("");
    // Recebimentos: o valor na trilha só para quem confere (a soma estimaria o esperado da gaveta).
    const pagosGerente = (await como("gerente").get(`/pdv/turno/rastreabilidade?turnoId=${ids.turno}&tipo=PAGAMENTO`).expect(200)).body.eventos;
    expect(pagosGerente.length).toBeGreaterThan(0);
    expect(pagosGerente[0].detalhe).toMatch(/R\$/);
    const pagosLeitor = (await como("leitor").get(`/pdv/turno/rastreabilidade?turnoId=${ids.turno}&tipo=PAGAMENTO`).expect(200)).body.eventos;
    expect(pagosLeitor.every((e: { detalhe: string }) => e.detalhe === "")).toBe(true);
    // Com o turno escolhido, o dia civil não corta o que passou da meia-noite.
    const comDiaQualquer = await como("gerente").get(`/pdv/turno/rastreabilidade?dia=2000-01-01&turnoId=${ids.turno}&tipo=SANGRIA`).expect(200);
    expect(comDiaQualquer.body.eventos).toHaveLength(1);

    // Página por cursor, sem repetir nem pular.
    const todos = (await como("gerente").get(`/pdv/turno/rastreabilidade?turnoId=${ids.turno}&limite=200`).expect(200)).body.eventos as Array<{ id: string }>;
    const p1 = await como("gerente").get(`/pdv/turno/rastreabilidade?turnoId=${ids.turno}&limite=5`).expect(200);
    const p2 = await como("gerente").get(`/pdv/turno/rastreabilidade?turnoId=${ids.turno}&limite=5&cursor=${p1.body.proximo}`).expect(200);
    expect([...p1.body.eventos, ...p2.body.eventos].map((e: { id: string }) => e.id)).toEqual(todos.slice(0, 10).map((e) => e.id));

    const historico = await como("caixa").get(`/pdv/pedidos/${ids.pedidoBalcao}/historico`).expect(200);
    const acoes = historico.body.map((e: { acao: string; detalhe: string }) => `${e.acao} ${e.detalhe}`);
    expect(acoes).toEqual(expect.arrayContaining(["abriu a conta ", "informou CPF/CNPJ CPF final 25", expect.stringMatching(/^cancelou a conta aberta por engano/)]));
    expect(JSON.stringify(historico.body)).not.toContain("52998224725");

    const opcoes = await como("gerente").get(`/pdv/turno/rastreabilidade/opcoes?dia=${todos.length ? new Date().toISOString().slice(0, 10) : ""}`).expect(200);
    expect(opcoes.body.tipos.length).toBeGreaterThan(30);

    const csv = await como("gerente").get(`/pdv/turno/rastreabilidade/csv?turnoId=${ids.turno}`).expect(200);
    expect(csv.headers["content-type"]).toMatch(/text\/csv/);
    expect(csv.text.startsWith("\uFEFFData e hora;Ação;Detalhe;Quem")).toBe(true);
    expect(csv.text.split("\r\n").filter(Boolean)).toHaveLength(todos.length + 1);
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
    const registro = await prisma.pdvSenha.findUnique({ where: { pessoaId: USUARIOS.gerente.id } });
    expect(registro?.bloqueadoAte?.getTime()).toBeGreaterThan(Date.now() + 4 * 60 * 1000);
    // Supervisor sem a permissão de supervisão é recusado mesmo com PIN válido.
    await prisma.pdvSenha.update({ where: { pessoaId: USUARIOS.gerente.id }, data: { bloqueadoAte: null } });
    await prisma.pdvSenha.upsert({ where: { pessoaId: USUARIOS.leitor.id }, update: {}, create: { pessoaId: USUARIOS.leitor.id, senhaHash: registro!.senhaHash } });
    await como("caixa").post(`/pdv/pedidos/${pedido}/cancelar`, { clientId: uid(), motivo: "teste de permissão", autorizacao: { supervisorId: USUARIOS.leitor.id, pin: PIN } }).expect(403);
    ids.pedidoTurno2 = pedido;
  }, 30_000);

  test("ninguém aprova a própria ação: supervisor operando não usa o próprio PIN", async () => {
    sessoes.gerente = (await como("gerente").post("/pdv/sessoes", { terminalId: ids.terminal2 }).expect(201)).body.id;
    const g = como("gerente");
    await prisma.pdvSenha.update({ where: { pessoaId: USUARIOS.gerente.id }, data: { tentativasFalhas: 0, bloqueadoAte: null } });
    const recusada = await g.post(`/pdv/pedidos/${ids.pedidoTurno2}/cancelar`, { clientId: uid(), motivo: "autoaprovação", autorizacao: { supervisorId: USUARIOS.gerente.id, pin: PIN } }).expect(403);
    expect(recusada.body.message).toMatch(/outra pessoa/i);
    // A recusa não gasta tentativa do PIN e fica registrada.
    const registro = await prisma.pdvSenha.findUnique({ where: { pessoaId: USUARIOS.gerente.id } });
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

  // Fase 2 (c): NFC-e no fechamento, com o turno 2 aberto e os cadastros fiscais da Fase 2 (a).
  casosDeEmissao(como, ids, () => ({ supervisorId: USUARIOS.gerente.id, pin: PIN }), { ap: (t) => ap(t), operadorId: USUARIOS.caixa.id, senha: SENHA_CAIXA });
  casosDaDivisao(como, ids, () => ({ supervisorId: USUARIOS.gerente.id, pin: PIN }));
  // O que a casa usa para abrir conta: mesa, comanda numerada e balcão.
  casosDosModosDeVenda(como, ids);
  // Relatórios (PR 1): grupo e setor gravados no item vendido.
  casosDoGrupoESetorNoItem(como, ids);
  // Relatórios (PR 2): pessoas informadas.
  casosDasPessoasNaMesa(como, ids);
  casosDasMaquininhas(como, ids);
  casosDoFechamento(como, ids);
  casosDeMotivosECortesia(como, ids, () => ({ supervisorId: USUARIOS.gerente.id, pin: PIN }));
  casosDaCorrecaoDePagamento(como, ids, () => ({ supervisorId: USUARIOS.gerente.id, pin: PIN }));
  // Relatórios (PR 4): o cálculo do painel e a permissão.
  casosDosNumeros(como, ids, { leitorId: USUARIOS.leitor.id }, () => ({ supervisorId: USUARIOS.gerente.id, pin: PIN }));
  // Comandas de produção por ambiente (Cozinha, Bar…), com a impressora de teste.
  casosDaProducao(como, ids, () => ({ supervisorId: USUARIOS.gerente.id, pin: PIN }));

  // Fase A1 (d): pessoas e papéis do próprio PDV.
  casosDePessoas(como, comoConta, USUARIOS.gerente.id, USUARIOS.caixa.id);
  casosDaTrilha(como, USUARIOS.gerente.id);

  test("tentativas de PIN simultâneas não passam do limite de 5", async () => {
    const c = como("caixa");
    await prisma.pdvSenha.update({ where: { pessoaId: USUARIOS.gerente.id }, data: { tentativasFalhas: 0, bloqueadoAte: null } });
    const sessao = (await c.post("/pdv/sessoes", { terminalId: ids.terminal }).expect(201)).body.id;
    expect(sessao).toBe(sessoes.caixa);
    const pedido = (await c.post("/pdv/comandas", { clientId: uid(), pessoas: 1, sessaoId: sessao }).expect(201)).body.id;
    const respostas = await Promise.all(Array.from({ length: 12 }, () =>
      c.post(`/pdv/pedidos/${pedido}/cancelar`, { clientId: uid(), motivo: "ataque em paralelo", autorizacao: { supervisorId: USUARIOS.gerente.id, pin: "907312" } })));
    const status = respostas.map((r) => r.status);
    // Só 5 tentativas chegam ao bcrypt: 4 recusadas (403) e a 5ª bloqueia; o resto já encontra o bloqueio (423).
    expect(status.filter((x) => x === 403)).toHaveLength(4);
    expect(status.filter((x) => x === 423)).toHaveLength(8);
    const falhas = await prisma.$queryRaw<Array<{ n: bigint }>>`SELECT count(*) AS n FROM "AuditLog" WHERE "action" IN ('PDV_SENHA_FALHA', 'PDV_SENHA_BLOQUEADA') AND "entityId" = ${USUARIOS.gerente.id}`;
    expect(Number(falhas[0].n)).toBeGreaterThanOrEqual(5);
    await prisma.pdvSenha.update({ where: { pessoaId: USUARIOS.gerente.id }, data: { tentativasFalhas: 0, bloqueadoAte: null } });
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

  // ── Aparelho pareado: login próprio do PDV (Fase 1B, PR b) ─────────────────────
  // Ficam no fim: usam o 2º turno aberto acima, e o teste do limite por IP bloqueia o pareamento deste endereço.
  const aparelho: Record<string, string> = {};
  const ap = (token?: string) => {
    const h: Record<string, string> = token ? { Authorization: `Bearer ${token}` } : {};
    return {
      get: (rota: string) => request(app).get(`/pdv-aparelho${rota}`).set(h),
      post: (rota: string, corpo: object = {}) => request(app).post(`/pdv-aparelho${rota}`).set(h).send(corpo),
      put: (rota: string, corpo: object) => request(app).put(`/pdv-aparelho${rota}`).set(h).send(corpo),
    };
  };
  const sha256 = (valor: string) => createHash("sha256").update(valor).digest("hex");
  const gerarCodigo = async (terminalId: string) => (await como("gerente").post(`/pdv/cadastros/terminais/${terminalId}/pareamento`).expect(201)).body.codigo as string;

  test("aparelho: código de uso único, gerar outro cancela o anterior, e o banco guarda só o hash", async () => {
    const g = como("gerente");
    ids.salao = (await g.post("/pdv/cadastros/terminais", { nome: "PC do salão", tipo: "CAIXA", modo: "COMPARTILHADO", janelaSegundos: 30 }).expect(201)).body.id;
    ids.celular = (await g.post("/pdv/cadastros/terminais", { nome: "Celular do garçom", tipo: "GARCOM" }).expect(201)).body.id;
    await como("leitor").post(`/pdv/cadastros/terminais/${ids.salao}/pareamento`).expect(403);

    const primeiro = await gerarCodigo(ids.salao);
    expect(primeiro).toMatch(/^[A-Z2-9]{4}-[A-Z2-9]{4}$/);
    const segundo = await gerarCodigo(ids.salao);
    const pendentes = await prisma.pdvPareamento.findMany({ where: { terminalId: ids.salao } });
    expect(pendentes.map((p) => p.codigoHash)).toContain(sha256(segundo.replace("-", "")));
    expect(JSON.stringify(pendentes)).not.toContain(segundo.replace("-", ""));
    await ap().post("/parear", { codigo: primeiro }).expect(403);

    const pareado = await ap().post("/parear", { codigo: segundo.toLowerCase() }).expect(201);
    aparelho.salao = pareado.body.token;
    expect(aparelho.salao).toMatch(/^pdvap_[a-f0-9]{64}$/);
    const registro = await prisma.pdvAparelho.findFirstOrThrow({ where: { terminalId: ids.salao } });
    expect(registro.tokenHash).toBe(sha256(aparelho.salao));
    expect(JSON.stringify(registro)).not.toContain(aparelho.salao);
    await ap().post("/parear", { codigo: segundo }).expect(403);
    ids.aparelhoSalao = registro.id;

    aparelho.celular = (await ap().post("/parear", { codigo: await gerarCodigo(ids.celular), nome: "Celular do atendente" }).expect(201)).body.token;
    const pareados = await prisma.pdvEvento.findMany({ where: { tipo: "APARELHO_PAREADO", terminalId: { in: [ids.salao, ids.celular] } } });
    expect(pareados).toHaveLength(2);
    expect(pareados.every((e) => e.operadorId === USUARIOS.gerente.id)).toBe(true);
  });

  test("aparelho: o token não abre o ERP, não expira parado e sozinho não faz nada", async () => {
    const real = await vi.importActual<typeof import("../../security/security-utils.js")>("../../security/security-utils.js");
    expect(await real.getSessionUser({ headers: { authorization: `Bearer ${aparelho.salao}` } })).toBeNull();
    await ap().get("/eu").expect(401);
    await ap(`pdvap_${"0".repeat(64)}`).get("/eu").expect(401);

    // 30 dias sem uso: continua logado.
    await prisma.pdvAparelho.update({ where: { id: ids.aparelhoSalao }, data: { ultimoUsoEm: new Date(Date.now() - 30 * 24 * 3600 * 1000) } });
    const eu = await ap(aparelho.salao).get("/eu").expect(200);
    expect(eu.body).toMatchObject({ terminal: { nome: "PC do salão", modo: "COMPARTILHADO", janelaSegundos: 30 }, turnoAberto: true, identificacao: null });
    // A grade mostra quem vende e tem senha; quem só consulta, não.
    const nomes = eu.body.pessoas.map((p: { id: string }) => p.id);
    expect(nomes).toEqual(expect.arrayContaining([USUARIOS.gerente.id, USUARIOS.caixa.id]));
    expect(nomes).not.toContain(USUARIOS.leitor.id);
    expect(JSON.stringify(eu.body)).not.toMatch(/hash/i);

    const semPessoa = await ap(aparelho.salao).get("/mapa").expect(428);
    expect(semPessoa.body.code).toBe("IDENTIFICACAO_NECESSARIA");
    await ap(aparelho.salao).post("/comandas", { clientId: uid(), pessoas: 1 }).expect(428);
  });

  test("aparelho compartilhado: duas pessoas na mesma conta, cada ação no nome de quem se identificou", async () => {
    const pc = ap(aparelho.salao);
    await pc.post("/identificar", { operadorId: USUARIOS.caixa.id, senha: "000001" }).expect(403);
    await pc.post("/identificar", { operadorId: USUARIOS.leitor.id, senha: SENHA_CAIXA }).expect(403);
    const caixa = await pc.post("/identificar", { operadorId: USUARIOS.caixa.id, senha: SENHA_CAIXA }).expect(200);
    expect(caixa.body).toMatchObject({ nome: USUARIOS.caixa.name });
    expect(new Date(caixa.body.expiraEm).getTime()).toBeGreaterThan(Date.now());
    const pedido = (await pc.post("/comandas", { clientId: uid(), pessoas: 2 }).expect(201)).body.id;
    await pc.post(`/pedidos/${pedido}/itens`, { itens: [{ clientId: uid(), produtoId: ids.prato, quantidade: 1 }] }).expect(201);

    await pc.post("/identificar", { operadorId: USUARIOS.gerente.id, senha: PIN }).expect(200);
    await pc.post(`/pedidos/${pedido}/itens`, { itens: [{ clientId: uid(), produtoId: ids.suco, quantidade: 1 }] }).expect(201);

    const eventos = await prisma.pdvEvento.findMany({ where: { pedidoId: pedido, tipo: "ITEM_LANCADO" }, orderBy: { em: "asc" } });
    expect(eventos.map((e) => e.operadorId)).toEqual([USUARIOS.caixa.id, USUARIOS.gerente.id]);
    for (const e of eventos) expect(e).toMatchObject({ forma: "SENHA_PDV", aparelhoId: ids.aparelhoSalao, terminalId: ids.salao, usuarioSessaoId: null });
    const itens = await prisma.pdvItemPedido.findMany({ where: { pedidoId: pedido }, orderBy: { lancadoEm: "asc" } });
    expect(itens.map((i) => i.operadorId)).toEqual([USUARIOS.caixa.id, USUARIOS.gerente.id]);
    const trocada = await prisma.pdvIdentificacao.findFirst({ where: { operadorId: USUARIOS.caixa.id, aparelhoId: ids.aparelhoSalao } });
    expect(trocada?.motivoFim).toBe("TROCA");
    // Conferir caixa no aparelho pede a senha de quem confere (a janela da identificação não basta).
    const caixaDoTurno = await prisma.pdvCaixa.findFirstOrThrow({ where: { turno: { status: "ABERTO" } } });
    const semSenha = await pc.post(`/turno/caixas/${caixaDoTurno.id}/conferir`, { justificativa: "teste" }).expect(403);
    expect(semSenha.body.message).toMatch(/senha do PDV/);
    await pc.post(`/turno/caixas/${caixaDoTurno.id}/conferir`, { justificativa: "teste", senha: PIN }).expect(409);
    ids.pedidoAparelho = pedido;
  });

  test("preferências: cada pessoa tem as suas, no aparelho e no ERP; sem nada salvo, o padrão", async () => {
    const PADRAO = { mostrarMesasLivres: true, permanecerNaMesa: true, exibirPosicaoNaMesa: false };
    const pc = ap(aparelho.salao);
    await pc.post("/identificar", { operadorId: USUARIOS.caixa.id, senha: SENHA_CAIXA }).expect(200);
    expect((await pc.get("/preferencias").expect(200)).body).toEqual({ ...PADRAO, mostrarMesasLivres: true });
    expect((await pc.post("/preferencias", { mostrarMesasLivres: false }).expect(200)).body).toEqual({ ...PADRAO, mostrarMesasLivres: false });
    // A mesma pessoa pelo ERP vê o que salvou no aparelho; outra pessoa continua no padrão.
    expect((await como("caixa").get("/pdv/preferencias").expect(200)).body).toEqual({ ...PADRAO, mostrarMesasLivres: false });
    expect((await como("gerente").get("/pdv/preferencias").expect(200)).body).toEqual({ ...PADRAO, mostrarMesasLivres: true });
    // Corpo vazio não apaga nada; campo desconhecido ou tipo errado é recusado.
    expect((await como("caixa").post("/pdv/preferencias", {}).expect(200)).body).toEqual({ ...PADRAO, mostrarMesasLivres: false });
    await como("caixa").post("/pdv/preferencias", { mostrarMesasLivres: "não" }).expect(400);
    await como("caixa").post("/pdv/preferencias", { outra: true }).expect(400);
    expect((await como("caixa").post("/pdv/preferencias", { mostrarMesasLivres: true }).expect(200)).body).toEqual({ ...PADRAO, mostrarMesasLivres: true });
    // As três configurações do aparelho: cada uma muda sozinha.
    expect((await como("caixa").post("/pdv/preferencias", { permanecerNaMesa: false }).expect(200)).body).toEqual({ ...PADRAO, permanecerNaMesa: false });
    expect((await como("caixa").post("/pdv/preferencias", { exibirPosicaoNaMesa: true }).expect(200)).body)
      .toEqual({ ...PADRAO, permanecerNaMesa: false, exibirPosicaoNaMesa: true });
    await como("caixa").post("/pdv/preferencias", { exibirPosicaoNaMesa: "sim" }).expect(400);
    await como("caixa").post("/pdv/preferencias", { permanecerNaMesa: true, exibirPosicaoNaMesa: false }).expect(200);
    await pc.post("/identificar", { operadorId: USUARIOS.gerente.id, senha: PIN }).expect(200);
  });

  test("aparelho: quem fez não autoriza; outra pessoa autoriza com a própria senha", async () => {
    const pc = ap(aparelho.salao);
    const p = ids.pedidoAparelho;
    // Gerente identificado: não autoriza a própria remoção de taxa.
    const propria = await pc.post(`/pedidos/${p}/taxa`, { clientId: uid(), removida: true, motivo: "teste no aparelho", autorizacao: { supervisorId: USUARIOS.gerente.id, pin: PIN } }).expect(403);
    expect(propria.body.message).toMatch(/outra pessoa/i);
    await pc.post("/identificar", { operadorId: USUARIOS.caixa.id, senha: SENHA_CAIXA }).expect(200);
    await pc.post(`/pedidos/${p}/taxa`, { clientId: uid(), removida: true, motivo: "teste no aparelho", autorizacao: { supervisorId: USUARIOS.gerente.id, pin: PIN } }).expect(200);
    const evento = await prisma.pdvEvento.findFirstOrThrow({ where: { pedidoId: p, tipo: "TAXA_SERVICO" } });
    expect(evento).toMatchObject({ operadorId: USUARIOS.caixa.id, supervisorId: USUARIOS.gerente.id, forma: "SENHA_PDV" });
  });

  test("aparelho: a janela do compartilhado vence; o pessoal fica até sair", async () => {
    await prisma.pdvIdentificacao.updateMany({ where: { aparelhoId: ids.aparelhoSalao, revogadaEm: null }, data: { expiraEm: new Date(Date.now() - 1000) } });
    await ap(aparelho.salao).get("/mapa").expect(428);
    const vencida = await prisma.pdvIdentificacao.findFirstOrThrow({ where: { aparelhoId: ids.aparelhoSalao }, orderBy: { criadaEm: "desc" } });
    expect(vencida.motivoFim).toBe("JANELA");

    const cel = ap(aparelho.celular);
    const pessoal = await cel.post("/identificar", { operadorId: USUARIOS.caixa.id, senha: SENHA_CAIXA }).expect(200);
    expect(pessoal.body.expiraEm).toBeNull();
    for (let i = 0; i < 3; i += 1) await cel.get("/mapa").expect(200);
    expect((await cel.get("/eu").expect(200)).body.identificacao).toMatchObject({ operadorId: USUARIOS.caixa.id });
    // Pessoa desativada: a identificação cai na próxima ação.
    await prisma.user.update({ where: { id: USUARIOS.caixa.id }, data: { isActive: false } });
    await cel.get("/mapa").expect(428);
    await prisma.user.update({ where: { id: USUARIOS.caixa.id }, data: { isActive: true } });
    await cel.post("/identificar", { operadorId: USUARIOS.caixa.id, senha: SENHA_CAIXA }).expect(200);
    await cel.post("/sair").expect(200);
    await cel.get("/mapa").expect(428);
  });

  test("aparelho: 5 erros bloqueiam só aquela pessoa e derrubam a identificação dela; o gestor libera", async () => {
    const cel = ap(aparelho.celular);
    await cel.post("/identificar", { operadorId: USUARIOS.caixa.id, senha: SENHA_CAIXA }).expect(200);
    const pc = ap(aparelho.salao);
    for (let i = 0; i < 4; i += 1) await pc.post("/identificar", { operadorId: USUARIOS.caixa.id, senha: "907312" }).expect(403);
    await pc.post("/identificar", { operadorId: USUARIOS.caixa.id, senha: "907312" }).expect(423);
    await cel.get("/mapa").expect(428);
    // O gerente continua entrando: o bloqueio é por pessoa.
    await pc.post("/identificar", { operadorId: USUARIOS.gerente.id, senha: PIN }).expect(200);
    expect(await prisma.pdvEvento.count({ where: { tipo: "SENHA_BLOQUEADA", depois: { path: ["pessoa"], equals: USUARIOS.caixa.id } } })).toBeGreaterThanOrEqual(1);

    const pessoas = await como("gerente").get("/pdv/cadastros/pessoas").expect(200);
    expect(pessoas.body.find((p: { id: string }) => p.id === USUARIOS.caixa.id)).toMatchObject({ senha: "BLOQUEADA_POR_ERROS" });
    expect(JSON.stringify(pessoas.body)).not.toMatch(/\$2[aby]\$/);
    await como("leitor").get("/pdv/cadastros/pessoas").expect(403);
    await como("gerente").post(`/pdv/cadastros/pessoas/${USUARIOS.caixa.id}/senha`, { acao: "liberar", motivo: "errou digitando" }).expect(200);
    await cel.post("/identificar", { operadorId: USUARIOS.caixa.id, senha: SENHA_CAIXA }).expect(200);
    expect(JSON.stringify(await prisma.pdvEvento.findMany())).not.toMatch(new RegExp(`${PIN}|${SENHA_CAIXA}|pdvap_`));
  }, 30_000);

  test("senha: o bloqueio cresce no mesmo dia (5, 15, 60 min) e volta a 5 depois que o gestor libera", async () => {
    const gerente = await prisma.pdvSenha.findUniqueOrThrow({ where: { pessoaId: USUARIOS.gerente.id } });
    // Desde a contração (A1 (g)) a senha exige a pessoa. A semente só cria pessoa para quem tem permissão do PDV; o
    // estoque não tem, e num banco novo ainda não existe (nos antigos sobrava de rodadas anteriores).
    await prisma.pdvPessoa.upsert({
      where: { id: USUARIOS.estoque.id }, update: {},
      create: { id: USUARIOS.estoque.id, nome: USUARIOS.estoque.name, origem: "MIGRACAO_A1", usuarioErpId: USUARIOS.estoque.id },
    });
    await prisma.pdvSenha.upsert({
      where: { pessoaId: USUARIOS.estoque.id }, update: { senhaHash: gerente.senhaHash, tentativasFalhas: 0, bloqueadoAte: null, ativo: true },
      create: { pessoaId: USUARIOS.estoque.id, senhaHash: gerente.senhaHash },
    });
    const autor = { userId: USUARIOS.caixa.id, ipAddress: null, userAgent: "teste", forma: "SENHA_PDV" as const };
    const minuto = 60_000;
    const inicio = Date.now();
    const errarCinco = async (offsetMin: number) => {
      const agora = new Date(inicio + offsetMin * minuto);
      for (let i = 0; i < MAX_TENTATIVAS; i += 1) {
        await expect(conferirSenha({ userId: USUARIOS.estoque.id, senha: "907312", autor, agora })).rejects.toMatchObject({ status: i < MAX_TENTATIVAS - 1 ? 403 : 423 });
      }
      const { bloqueadoAte } = await prisma.pdvSenha.findUniqueOrThrow({ where: { pessoaId: USUARIOS.estoque.id } });
      return Math.round((bloqueadoAte!.getTime() - agora.getTime()) / minuto);
    };
    expect(await errarCinco(0)).toBe(5);
    expect(await errarCinco(6)).toBe(15);
    expect(await errarCinco(30)).toBe(60);
    expect(await errarCinco(100)).toBe(60);
    await como("gerente").post(`/pdv/cadastros/pessoas/${USUARIOS.estoque.id}/senha`, { acao: "liberar", motivo: "conversou com a pessoa" }).expect(200);
    expect(await errarCinco(200)).toBe(5);
    // Bloqueio manual do gestor não sobe a escada: depois dele, o próximo automático é o 2º (15), não o 3º.
    await como("gerente").post(`/pdv/cadastros/pessoas/${USUARIOS.estoque.id}/senha`, { acao: "bloquear", motivo: "afastado no dia" }).expect(200);
    await prisma.pdvSenha.update({ where: { pessoaId: USUARIOS.estoque.id }, data: { ativo: true, tentativasFalhas: 0, bloqueadoAte: null } });
    expect(await errarCinco(300)).toBe(15);
    // Zerar a senha também recomeça a escada.
    await como("gerente").post(`/pdv/cadastros/pessoas/${USUARIOS.estoque.id}/senha`, { acao: "zerar", motivo: "esqueceu a senha" }).expect(200);
    await prisma.pdvSenha.create({ data: { pessoaId: USUARIOS.estoque.id, senhaHash: gerente.senhaHash } });
    expect(await errarCinco(400)).toBe(5);
    await prisma.pdvSenha.update({ where: { pessoaId: USUARIOS.estoque.id }, data: { tentativasFalhas: 0, bloqueadoAte: null } });
  }, 90_000);

  test("aparelho: erros de senha demais param o aparelho, não as pessoas nem os outros aparelhos", async () => {
    const pc = ap(aparelho.salao);
    const pessoas = [USUARIOS.gerente.id, USUARIOS.caixa.id];
    const zerarPessoas = () => prisma.pdvSenha.updateMany({ where: { pessoaId: { in: pessoas } }, data: { tentativasFalhas: 0, bloqueadoAte: null } });
    // Ninguém chega a bloquear (as tentativas das pessoas são zeradas a cada volta), mas o aparelho soma os erros de todos.
    let status = 0;
    for (let i = 0; i < MAX_ERROS_POR_APARELHO + 1 && status !== 429; i += 1) {
      if (i % 2 === 0) await zerarPessoas();
      status = (await pc.post("/identificar", { operadorId: pessoas[i % 2], senha: "907312" })).status;
    }
    expect(status).toBe(429);
    const antes = await prisma.pdvSenha.findUniqueOrThrow({ where: { pessoaId: USUARIOS.gerente.id } });
    // Nem a senha certa entra por este aparelho, e a tentativa barrada não gasta a vez da pessoa.
    const barrada = await pc.post("/identificar", { operadorId: USUARIOS.gerente.id, senha: PIN }).expect(429);
    expect(barrada.body.message).toMatch(/neste aparelho/);
    expect((await prisma.pdvSenha.findUniqueOrThrow({ where: { pessoaId: USUARIOS.gerente.id } })).tentativasFalhas).toBe(antes.tentativasFalhas);
    // Outro aparelho segue normal.
    await ap(aparelho.celular).post("/identificar", { operadorId: USUARIOS.gerente.id, senha: PIN }).expect(200);
    await prisma.pdvSenha.updateMany({ where: { pessoaId: { in: pessoas } }, data: { tentativasFalhas: 0, bloqueadoAte: null } });
  }, 60_000);

  test("aparelho: pedidos simultâneos no limite não passam do teto de erros juntos", async () => {
    const terminal = (await como("gerente").post("/pdv/cadastros/terminais", { nome: "Tablet de teste", tipo: "GARCOM" }).expect(201)).body.id;
    const token = (await ap().post("/parear", { codigo: await gerarCodigo(terminal) }).expect(201)).body.token;
    const tablet = ap(token);
    const tabletId = (await prisma.pdvAparelho.findFirstOrThrow({ where: { terminalId: terminal } })).id;
    const pessoas = [USUARIOS.gerente.id, USUARIOS.caixa.id];
    const zerarPessoas = () => prisma.pdvSenha.updateMany({ where: { pessoaId: { in: pessoas } }, data: { tentativasFalhas: 0, bloqueadoAte: null } });
    const errosDoTablet = () => prisma.pdvEvento.count({ where: { aparelhoId: tabletId, tipo: { in: ["SENHA_FALHOU", "SENHA_BLOQUEADA"] } } });
    for (let i = 0; i < MAX_ERROS_POR_APARELHO - 1; i += 1) {
      if (i % 2 === 0) await zerarPessoas();
      await tablet.post("/identificar", { operadorId: pessoas[i % 2], senha: "907312" }).expect(403);
    }
    await zerarPessoas();
    expect(await errosDoTablet()).toBe(MAX_ERROS_POR_APARELHO - 1);
    // Falta 1 erro para o teto: de 4 pedidos ao mesmo tempo, só 1 chega à senha.
    const juntos = await Promise.all([0, 1, 2, 3].map((i) => tablet.post("/identificar", { operadorId: pessoas[i % 2], senha: "907312" })));
    expect(juntos.map((r) => r.status).sort()).toEqual([403, 429, 429, 429]);
    expect(await errosDoTablet()).toBe(MAX_ERROS_POR_APARELHO);
    await zerarPessoas();
  }, 60_000);

  // A1 (f): gestão no aparelho e código de cadastro de senha, com o 2º turno ainda aberto.
  casosDaGestaoNoAparelho(como, ap, { gerenteId: USUARIOS.gerente.id, caixaId: USUARIOS.caixa.id, senhaCaixa: SENHA_CAIXA, pin: PIN, gerarCodigo });
  casosDoServidorDaLoja(como, { gerenteId: USUARIOS.gerente.id, pin: PIN, caixaId: USUARIOS.caixa.id, senhaCaixa: SENHA_CAIXA, gerarCodigo });

  test("aparelho revogado volta ao pareamento na próxima requisição", async () => {
    const celular = await prisma.pdvAparelho.findFirstOrThrow({ where: { terminalId: ids.celular } });
    await como("leitor").post(`/pdv/cadastros/aparelhos/${celular.id}/revogar`, { motivo: "celular perdido" }).expect(403);
    const lista = await como("gerente").get("/pdv/cadastros/aparelhos").expect(200);
    expect(lista.body.map((a: { id: string }) => a.id)).toContain(celular.id);
    expect(JSON.stringify(lista.body)).not.toContain(celular.tokenHash);
    await como("gerente").post(`/pdv/cadastros/aparelhos/${celular.id}/revogar`, { motivo: "celular perdido" }).expect(200);
    const depois = await ap(aparelho.celular).get("/mapa").expect(401);
    expect(depois.body.code).toBe("APARELHO_INVALIDO");
    expect(await prisma.pdvSessao.count({ where: { aparelhoId: celular.id, fechadaEm: null } })).toBe(0);
    expect(await prisma.pdvIdentificacao.count({ where: { aparelhoId: celular.id, revogadaEm: null } })).toBe(0);
  });

  test("pareamento: códigos errados demais pelo mesmo endereço bloqueiam por 10 minutos", async () => {
    zerarLimitesDePareamento();
    const valido = await gerarCodigo(ids.celular);
    let status = 0;
    for (let i = 0; i < 6 && status !== 429; i += 1) status = (await ap().post("/parear", { codigo: "ABCD-EFGH" })).status;
    expect(status).toBe(429);
    await ap().post("/parear", { codigo: valido }).expect(429);
  });

  test("pareamento: endereço inventado no X-Forwarded-For não escapa do teto geral, e nada mais é gravado", async () => {
    zerarLimitesDePareamento();
    const antes = await prisma.pdvEvento.count({ where: { tipo: "PAREAMENTO_FALHOU" } });
    let status = 0;
    for (let i = 0; i < MAX_FALHAS_GERAL + 5 && status !== 429; i += 1) {
      status = (await ap().post("/parear", { codigo: "ABCD-EFGH" }).set("X-Forwarded-For", `10.0.${i}.1`)).status;
    }
    expect(status).toBe(429);
    await ap().post("/parear", { codigo: "ABCD-EFGH" }).set("X-Forwarded-For", "10.9.9.9").expect(429);
    expect(await prisma.pdvEvento.count({ where: { tipo: "PAREAMENTO_FALHOU" } }) - antes).toBe(MAX_FALHAS_GERAL);
    zerarLimitesDePareamento();
  }, 30_000);

  test("ipDoAparelho usa a última entrada do X-Forwarded-For", () => {
    const req = (xff?: string) => ({ headers: xff ? { "x-forwarded-for": xff } : {}, socket: { remoteAddress: "127.0.0.1" } }) as unknown as Parameters<typeof ipDoAparelho>[0];
    expect(ipDoAparelho(req("1.1.1.1, 203.0.113.7"))).toBe("203.0.113.7");
    expect(ipDoAparelho(req())).toBe("127.0.0.1");
  });

  // Fica por último: fecha o 2º turno direto no banco e muda o modo de caixa.
  test("dia anterior por conferir trava a abertura, salvo liberação; caixa por pessoa", async () => {
    await prisma.pdvSenha.update({ where: { pessoaId: USUARIOS.gerente.id }, data: { tentativasFalhas: 0, bloqueadoAte: null, ativo: true } });
    const anteriores = await prisma.turnoCaixa.findMany({ select: { id: true } });
    const tresDiasAtras = new Date(Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth(), new Date().getUTCDate() - 3));
    await prisma.turnoCaixa.updateMany({ where: { id: { in: anteriores.map((t) => t.id) } }, data: { status: "FECHADO", dataOperacional: tresDiasAtras } });
    await como("gerente").put("/pdv/cadastros/configuracao", { taxaServicoPercentual: "10", descontoMaximoSemSupervisor: "0.00", vendaPorPesoAtiva: false, modoCaixa: "POR_PESSOA" }).expect(200);
    const pendente = anteriores.find((t) => t.id !== ids.turno)!.id;
    await prisma.turnoCaixa.update({ where: { id: pendente }, data: { status: "EM_CONFERENCIA" } });
    // Modo de caixa não muda com turno em conferência.
    await como("gerente").put("/pdv/cadastros/configuracao", { taxaServicoPercentual: "10", descontoMaximoSemSupervisor: "0.00", vendaPorPesoAtiva: false, modoCaixa: "FIXO" }).expect(409);

    const recusado = await como("caixa").post("/pdv/turno/abrir", { numero: 1 }).expect(409);
    expect(recusado.body.message).toMatch(/ainda não foi conferido/);
    await como("caixa").post("/pdv/turno/abrir", { numero: 1, liberacao: { supervisorId: USUARIOS.leitor.id, pin: PIN, motivo: "contador confere amanhã" } }).expect(403);
    // Quem abre não se libera, mesmo podendo conferir; a recusa não gasta tentativa da senha.
    const autoliberacao = await como("gerente").post("/pdv/turno/abrir", { numero: 1, liberacao: { supervisorId: USUARIOS.gerente.id, pin: PIN, motivo: "eu mesmo" } }).expect(403);
    expect(autoliberacao.body.message).toMatch(/outra pessoa/i);
    expect((await prisma.pdvSenha.findUniqueOrThrow({ where: { pessoaId: USUARIOS.gerente.id } })).tentativasFalhas).toBe(0);
    const turno = await como("caixa").post("/pdv/turno/abrir", { numero: 1, liberacao: { supervisorId: USUARIOS.gerente.id, pin: PIN, motivo: "contador confere amanhã" } }).expect(201);
    expect(turno.body).toMatchObject({ modoCaixa: "POR_PESSOA", liberadoComDiaAbertoPorId: USUARIOS.gerente.id, motivoLiberacao: "contador confere amanhã" });
    expect(await prisma.pdvEvento.count({ where: { turnoId: turno.body.id, tipo: "DIA_ANTERIOR_LIBERADO", supervisorId: USUARIOS.gerente.id } })).toBe(1);
    expect(await prisma.pdvCaixa.count({ where: { turnoId: turno.body.id } })).toBe(0);
    const estadoAgora = await como("caixa").get("/pdv/estado").expect(200);
    expect(estadoAgora.body.turnosEmConferencia.map((t: { id: string }) => t.id)).toEqual([pendente]);

    sessoes.caixa = (await como("caixa").post("/pdv/sessoes", { terminalId: ids.terminal }).expect(201)).body.id;
    const conta = (await como("caixa").post("/pdv/comandas", { clientId: uid(), pessoas: 1 }).expect(201)).body.id;
    await como("caixa").post(`/pdv/pedidos/${conta}/itens`, { itens: [{ clientId: uid(), produtoId: ids.suco, quantidade: 1 }] }).expect(201);
    // Só recebe quem tem caixa aberto.
    const semCaixa = await como("caixa").post(`/pdv/pedidos/${conta}/pagamentos`, { clientId: uid(), forma: "DINHEIRO", valor: "20.00" }).expect(409);
    expect(semCaixa.body.message).toMatch(/Abra o seu caixa/);
    const meu = await como("caixa").post(`/pdv/turno/${turno.body.id}/caixas`, { fundoTroco: "50.00" }).expect(201);
    const deNovo = await como("caixa").post(`/pdv/turno/${turno.body.id}/caixas`, { fundoTroco: "50.00" }).expect(201);
    expect(deNovo.body.id).toBe(meu.body.id);
    expect(meu.body).toMatchObject({ modo: "POR_PESSOA", meu: true, status: "ABERTO" });

    // Suco 9,50 + 10% = 10,45; pagou 20 em dinheiro: troco 9,55 gravado no pagamento, com a conta ainda aberta.
    await como("caixa").post(`/pdv/pedidos/${conta}/pagamentos`, { clientId: uid(), forma: "DINHEIRO", valor: "20.00" }).expect(201);
    const pagamento = await prisma.pdvPagamento.findFirstOrThrow({ where: { pedidoId: conta } });
    expect([pagamento.caixaId, pagamento.trocoValor.toFixed(2)]).toEqual([meu.body.id, "9.55"]);

    // Sangria acima do esperado é aceita e marcada, sem a resposta revelar nada.
    const acima = uid();
    const resposta = await como("caixa").post(`/pdv/turno/${turno.body.id}/movimentos`, { clientId: acima, tipo: "SANGRIA", valor: "500.00", motivo: "depósito" }).expect(201);
    expect(resposta.body).not.toHaveProperty("acimaDoEsperado");
    expect((await prisma.turnoCaixaMovimento.findUniqueOrThrow({ where: { clientId: acima } })).acimaDoEsperado).toBe(true);
    // Outra pessoa não lança no caixa de quem não é dela, sem poder conferir.
    await como("leitor").post(`/pdv/turno/${turno.body.id}/movimentos`, { clientId: uid(), tipo: "SUPRIMENTO", valor: "1.00", motivo: "teste", caixaId: meu.body.id }).expect(403);

    // Conta aberta com pagamento recebido aqui ainda pode mudar o troco: o caixa não sai antes de fechá-la.
    const presa = await como("caixa").post(`/pdv/turno/caixas/${meu.body.id}/entregar`, { contagens: [{ forma: "DINHEIRO", contado: "0" }] }).expect(409);
    expect(presa.body.message).toMatch(/conta aberta/i);
    await como("caixa").post(`/pdv/pedidos/${conta}/fechar`, { clientId: uid() }).expect(200);
    await como("caixa").post(`/pdv/turno/caixas/${meu.body.id}/entregar`, { contagens: [{ forma: "DINHEIRO", contado: "0" }] }).expect(200);
    // 50 + 20 − 9,55 − 500 = −439,55: a sangria acima e a diferença pedem justificativa.
    const lista = await como("gerente").get(`/pdv/turno/${turno.body.id}/caixas`).expect(200);
    expect(lista.body.caixas[0].conferencia.contagens).toEqual([{ forma: "DINHEIRO", esperado: "-439.55", contado: "0.00", contadoConferencia: null, diferenca: "439.55" }]);
    expect(lista.body.caixas[0].conferencia.movimentos[0]).toMatchObject({ acimaDoEsperado: true });
    await como("gerente").post(`/pdv/turno/caixas/${meu.body.id}/conferir`, {}).expect(422);
    // Quem responde pelo caixa por pessoa não confere o próprio, mesmo que outra pessoa o tenha entregue.
    await prisma.pdvCaixa.update({ where: { id: meu.body.id }, data: { responsavelId: USUARIOS.gerente.id } });
    await como("gerente").post(`/pdv/turno/caixas/${meu.body.id}/conferir`, { justificativa: "teste" }).expect(403);
    await prisma.pdvCaixa.update({ where: { id: meu.body.id }, data: { responsavelId: USUARIOS.caixa.id } });
    await como("gerente").post(`/pdv/turno/caixas/${meu.body.id}/conferir`, { justificativa: "sangria digitada com zero a mais" }).expect(200);
    const fechado = await como("gerente").post(`/pdv/turno/${turno.body.id}/encerrar`, {}).expect(200);
    expect(fechado.body.turno.status).toBe("FECHADO");
    await prisma.pdvConfiguracao.update({ where: { id: "unica" }, data: { modoCaixa: "FIXO" } });
  }, 60_000);

  test("resumo do dia: sai quando todos os turnos do dia fecham, com os alertas do turno", async () => {
    await aguardarEnviosDoResumo();
    const turno = await prisma.turnoCaixa.findFirstOrThrow({ orderBy: { createdAt: "desc" } });
    const dia = turno.dataOperacional.toISOString().slice(0, 10);
    // O turno por pessoa fechou: o resumo dele saiu para os dois destinatários, com os alertas.
    const doTurno = await prisma.pdvEnvioResumo.findMany({ where: { turnoId: turno.id } });
    expect(doTurno.map((e) => e.status).sort()).toEqual(["ENVIADO", "ENVIADO"]);
    const textoDoTurno = enviados.find((e) => e.texto.includes(`${turno.numero}º turno de`) && e.texto.includes("liberado por"))!.texto;
    expect(textoDoTurno).toContain(`liberado por ${USUARIOS.gerente.name}: "contador confere amanhã"`);
    expect(textoDoTurno).toContain("1 sangria acima do dinheiro esperado na gaveta.");
    expect(textoDoTurno).toMatch(/Diferença de \+R\$ 439,55 no Caixa de Operador de caixa \(limite R\$ 5,00\)/);

    // Dia de um turno só: o resumo do dia sai no turno do dia seguinte ou à mão.
    expect(await prisma.pdvEnvioResumo.count({ where: { tipo: "DIA", dataOperacional: turno.dataOperacional } })).toBe(0);
    await como("leitor").post(`/pdv/turno/dia/${dia}/resumo`, {}).expect(403);
    await como("gerente").post("/pdv/turno/dia/2026-02-30/resumo", {}).expect(422);
    enviados.length = 0;
    const doDia = await como("gerente").post(`/pdv/turno/dia/${dia}/resumo`, {}).expect(200);
    expect(doDia.body.map((e: { status: string }) => e.status)).toEqual(["ENVIADO", "ENVIADO"]);
    expect(enviados[0].texto).toContain("Resumo do dia");
    expect(enviados[0].texto).toMatch(/1º turno: R\$ 10,45 · diferença dos caixas \+R\$ 439,55/);
    await como("gerente").post(`/pdv/turno/dia/${dia}/resumo`, {}).expect(200);
    expect(enviados).toHaveLength(2);
  });

  // Fica por último: abre e fecha turnos direto no banco e devolve a loja à regra de sempre.
  test("quem abre o turno: só o gestor (padrão), o atendente com permissão ou o atendente com confirmação do gestor", async () => {
    const config = (quemAbreOTurno: string) => como("gerente").put("/pdv/cadastros/configuracao", { taxaServicoPercentual: "10", descontoMaximoSemSupervisor: "0.00", vendaPorPesoAtiva: false, quemAbreOTurno });
    // Fecha e empurra para um dia antigo e livre, para o número 1 do dia poder abrir de novo.
    let recuo = 100;
    const fecharTudo = async () => {
      for (const t of await prisma.turnoCaixa.findMany({ where: { OR: [{ status: { not: "FECHADO" } }, { dataOperacional: { gt: new Date(Date.now() - 50 * 86_400_000) } }] }, select: { id: true } })) {
        recuo += 1;
        await prisma.turnoCaixa.update({ where: { id: t.id }, data: { status: "FECHADO", dataOperacional: new Date(Date.UTC(2020, 0, 1) + recuo * 86_400_000) } });
      }
    };
    await fecharTudo();
    // Quem só opera (sem administrar cadastros): o ajuste individual dá a permissão de abrir o caixa e nada mais.
    await prisma.pdvPessoa.upsert({
      where: { id: USUARIOS.estoque.id }, update: {},
      create: { id: USUARIOS.estoque.id, nome: USUARIOS.estoque.name, origem: "MIGRACAO_A1", usuarioErpId: USUARIOS.estoque.id },
    });
    await prisma.pdvPessoaPermissao.upsert({
      where: { pessoaId_chave: { pessoaId: USUARIOS.estoque.id, chave: "pdv-turno" } },
      update: { ver: true, criar: true }, create: { pessoaId: USUARIOS.estoque.id, chave: "pdv-turno", ver: true, criar: true },
    });
    expect((await como("gerente").get("/pdv/cadastros").expect(200)).body.configuracao.quemAbreOTurno).toBe("GESTOR");

    // Padrão: o atendente não abre, e a recusa fica na trilha.
    const recusado = await como("estoque").post("/pdv/turno/abrir-pelo-atendente", { numero: 1, fundoTroco: "100.00" }).expect(403);
    expect(recusado.body.message).toMatch(/só o gestor/i);
    expect(await prisma.pdvAuditoria.count({ where: { acao: "PDV_ABERTURA_DE_TURNO_RECUSADA" } })).toBeGreaterThan(0);
    // Só quem administra os cadastros muda a regra.
    await como("leitor").put("/pdv/cadastros/configuracao", { taxaServicoPercentual: "10", descontoMaximoSemSupervisor: "0.00", vendaPorPesoAtiva: false, quemAbreOTurno: "ATENDENTE" }).expect(403);
    await config("QUALQUER").expect(400);

    // Atendente abre sozinho; sem permissão de abrir, continua recusado.
    await config("ATENDENTE").expect(200);
    await como("leitor").post("/pdv/turno/abrir-pelo-atendente", { numero: 1, fundoTroco: "100.00" }).expect(403);
    const sozinho = await como("estoque").post("/pdv/turno/abrir-pelo-atendente", { numero: 1, fundoTroco: "100.00" }).expect(201);
    expect(sozinho.body).toMatchObject({ regraDeAbertura: "ATENDENTE", abertoPorId: USUARIOS.estoque.id, confirmadoEm: null });
    expect((await como("gerente").get("/pdv/estado").expect(200)).body.turno.aguardaConfirmacao).toBe(false);
    await como("gerente").post(`/pdv/turno/${sozinho.body.id}/confirmar`, {}).expect(409);
    // Quem abriu também fecha, sem conferir caixa: só o turno que ele mesmo abriu, e quem não abriu continua recusado.
    await como("leitor").post(`/pdv/turno/${sozinho.body.id}/encerrar`, {}).expect(403);
    await como("estoque").post(`/pdv/turno/${sozinho.body.id}/encerrar`, {}).expect(200);
    expect((await prisma.turnoCaixa.findUniqueOrThrow({ where: { id: sozinho.body.id } })).status).not.toBe("ABERTO");
    const fechamento = await prisma.pdvAuditoria.findFirstOrThrow({ where: { acao: "PDV_VENDAS_ENCERRADAS", entidadeId: sozinho.body.id } });
    expect(fechamento.pessoaId).toBe(USUARIOS.estoque.id);
    expect(fechamento.depois).toMatchObject({ abertoPorId: USUARIOS.estoque.id, fechadoPorId: USUARIOS.estoque.id, mesmaPessoaQueAbriu: true });
    await fecharTudo();
    const doGestorAberto = await como("gerente").post("/pdv/turno/abrir-pelo-atendente", { numero: 1, fundoTroco: "100.00" }).expect(201);
    await como("estoque").post(`/pdv/turno/${doGestorAberto.body.id}/encerrar`, {}).expect(403);
    await como("gerente").post(`/pdv/turno/${doGestorAberto.body.id}/encerrar`, {}).expect(200);
    expect((await prisma.pdvAuditoria.findFirstOrThrow({ where: { acao: "PDV_VENDAS_ENCERRADAS", entidadeId: doGestorAberto.body.id } })).depois).toMatchObject({ mesmaPessoaQueAbriu: true, abertoPorId: USUARIOS.gerente.id });
    await fecharTudo();

    // Atendente abre e o turno fica provisório até o gestor confirmar.
    await config("ATENDENTE_CONFIRMA").expect(200);
    const provisorio = await como("estoque").post("/pdv/turno/abrir-pelo-atendente", { numero: 1, fundoTroco: "100.00" }).expect(201);
    expect(provisorio.body.regraDeAbertura).toBe("ATENDENTE_CONFIRMA");
    expect((await como("gerente").get("/pdv/estado").expect(200)).body.turno.aguardaConfirmacao).toBe(true);
    const antes = (await como("gerente").get(`/pdv/turno/${provisorio.body.id}/resumo`).expect(200)).body.turno.abertura;
    expect(antes).toMatchObject({ regra: "ATENDENTE_CONFIRMA", abertoPor: USUARIOS.estoque.name, confirmadoPor: null, aguardaConfirmacao: true });
    // O resumo e o fechamento avisam enquanto o turno não for confirmado.
    expect((await dadosDoTurno(provisorio.body.id)).alertas.join(" ")).toContain("ainda não confirmado");
    // Quem abriu não confirma o próprio turno; quem não confere caixa também não.
    await como("estoque").post(`/pdv/turno/${provisorio.body.id}/confirmar`, {}).expect(403);
    await como("leitor").post(`/pdv/turno/${provisorio.body.id}/confirmar`, {}).expect(403);
    await como("gerente").post(`/pdv/turno/${provisorio.body.id}/confirmar`, { observacao: "fundo conferido na gaveta" }).expect(200);
    const depois = await prisma.turnoCaixa.findUniqueOrThrow({ where: { id: provisorio.body.id } });
    expect([depois.confirmadoPorId, depois.confirmadoEm !== null]).toEqual([USUARIOS.gerente.id, true]);
    const trilha = await prisma.pdvAuditoria.findFirstOrThrow({ where: { acao: "PDV_TURNO_CONFIRMADO", entidadeId: provisorio.body.id } });
    expect(trilha.pessoaId).toBe(USUARIOS.gerente.id);
    expect((await dadosDoTurno(provisorio.body.id)).alertas.join(" ")).not.toContain("ainda não confirmado");
    expect((await como("gerente").get("/pdv/estado").expect(200)).body.turno.aguardaConfirmacao).toBe(false);
    await como("gerente").post(`/pdv/turno/${provisorio.body.id}/confirmar`, {}).expect(409);
    const aberturaTrilha = await prisma.pdvAuditoria.findFirstOrThrow({ where: { acao: "PDV_TURNO_ABERTO", entidadeId: provisorio.body.id } });
    expect(aberturaTrilha.depois).toMatchObject({ regraDeAbertura: "ATENDENTE_CONFIRMA" });
    await fecharTudo();

    // Controle, não barreira: o turno provisório fecha normalmente e a confirmação pode vir depois do fechamento.
    const aberto2 = await como("estoque").post("/pdv/turno/abrir-pelo-atendente", { numero: 1, fundoTroco: "100.00" }).expect(201);
    await como("gerente").post(`/pdv/turno/${aberto2.body.id}/encerrar`, {}).expect(200);
    const fechado2 = await prisma.turnoCaixa.findUniqueOrThrow({ where: { id: aberto2.body.id } });
    expect(fechado2.confirmadoEm).toBeNull();
    expect((await dadosDoTurno(aberto2.body.id)).alertas.join(" ")).toContain("ainda não confirmado");
    await como("gerente").post(`/pdv/turno/${aberto2.body.id}/confirmar`, {}).expect(200);
    expect((await prisma.turnoCaixa.findUniqueOrThrow({ where: { id: aberto2.body.id } })).confirmadoPorId).toBe(USUARIOS.gerente.id);
    await fecharTudo();

    // Gestor que abre pelo atendimento não precisa de confirmação: a abertura já é a dele.
    const doGestor = await como("gerente").post("/pdv/turno/abrir-pelo-atendente", { numero: 1, fundoTroco: "100.00" }).expect(201);
    expect(doGestor.body).toMatchObject({ regraDeAbertura: "GESTOR" });
    await fecharTudo();

    // A loja volta à regra de sempre, e o turno aberto pelo gestor continua pelo caminho de sempre.
    await config("GESTOR").expect(200);
    await como("estoque").post("/pdv/turno/abrir-pelo-atendente", { numero: 1, fundoTroco: "100.00" }).expect(403);
    await prisma.pdvPessoaPermissao.deleteMany({ where: { pessoaId: USUARIOS.estoque.id, chave: "pdv-turno" } });
  }, 60_000);

  casosDaOperacaoConfiguravel(como, USUARIOS.gerente.id, USUARIOS.estoque.id, PIN, { ap, gerarCodigo });
});
