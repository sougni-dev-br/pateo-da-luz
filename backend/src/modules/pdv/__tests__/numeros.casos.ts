// Relatórios, PR 4 (docs/pdv/PLANO_RELATORIOS.md §2, §3 e §5): um cálculo só para o painel e para o resumo do turno,
// e a permissão pdv-relatorios. Roda DENTRO de pdv.integracao.test.ts, com o turno e o caixa abertos.
// O dia de teste já tem contas dos outros casos: os valores do roteiro são conferidos pela diferença antes/depois.
import { randomUUID } from "node:crypto";
import type { AddressInfo } from "node:net";

import { beforeAll, describe, expect, test } from "vitest";
import type { Test } from "supertest";

import { app } from "../../../app.js";
import { prisma } from "../../../config/database.js";
import { diaDaColuna } from "../../../shared/fuso-sp.js";
import { dadosDoTurno } from "../resumo.texto.js";

type Cliente = { get: (rota: string) => Test; post: (rota: string, corpo?: object) => Test; put: (rota: string, corpo: object) => Test };
type Como = (quem: "gerente" | "caixa" | "leitor" | "estoque" | null) => Cliente;
type Conta = { id: string; comanda: { id: string }; turno: { id: string } };
type Soma = { linhas: number; unidades: string; valor: string };
export type Painel = {
  valoresOcultos: boolean;
  vendas: {
    bruto: string | null; liquido: string | null; taxaServico: string | null; total: string | null; acrescimos: { valor: string; contas: number };
    descontos: { valor: string; contas: number }; cortesias: { valor: string; itens: number }; taxaRemovida: { valor: string | null; contas: number };
  };
  contas: number; clientes: number; clientesInformados: { contas: number; pessoas: number };
  ticketConta: string | null; ticketCliente: string | null;
  cancelamentos: { itens: Soma; perdas: Soma; contasPagas: Soma & { contas: number }; valor: string; contas: number };
  formas: Array<{ forma: string; valor: string }>;
  setores: Array<{ setor: "BAR" | "COZINHA" | "OUTROS" | null; unidades: string; valor: string | null }>;
  emAberto: { contas: number; valor: string | null; contaPedida: number; abertaDesde: string | null };
  periodo: { de: string; ate: string };
  hoje: string; loja: string | null; turnoAberto: { numero: number; dia: string } | null;
  diferencaDeCaixa: null | { total: string; naoContados: number; caixas: Array<{ nome: string; diferenca: string | null }> };
};

type Ponto = { liquido: string | null; contas: number; clientes: number };
type Vendas = Omit<Painel, "emAberto" | "setores" | "diferencaDeCaixa" | "periodo"> & {
  periodo: { de: string; ate: string }; caixaAbertoDesde: string | null;
  porDia: Array<Ponto & { dia: string }>; porDiaDaSemana: Array<Ponto & { semana: number; dias: number }>; porHora: Array<Ponto & { hora: number }>;
};

type Vendido = { id: string; nome: string; unidade: string; quantidade: string; valor: string | null; parte: number | null };
type Produtos = {
  valoresOcultos: boolean; total: string | null; produtos: Array<Vendido & { grupo: string }>;
  grupos: Array<{ nome: string; valor: string | null; produtos: Vendido[] }>;
  quaseNaoVendem: { desde: string; produtos: Array<{ id: string; quantidade: string; novo: boolean; unidade: string }> };
};

type Pagamentos = {
  valoresOcultos: boolean; total: string | null; totais: Array<{ forma: string; valor: string }>; quantos: number; estornados: number;
  foraDasVendas: null | { contaCancelada: { quantos: number }; emAberto: { quantos: number } };
  pagamentos: Array<{ forma: string; estornado: boolean; conta: string; nsu: string | null; semNsu: boolean; quem: string }>;
};
type Cancelamentos = {
  quadros: { acoes: number; conta: { pagas: number; semPagar: number }; antes: { itens: number; valor: string }; perda: { itens: number; valor: string }; desconto: { contas: number; valor: string }; cortesia: { itens: number; valor: string } };
  quantas: number; acoes: Array<{ titulo: string; tipos: string[]; valor: string; quem: string; autorizou: string | null; motivo: string; depoisDaPreConta: boolean }>;
};

type Atendentes = {
  valoresOcultos: boolean; normal: { cancelado: number | null };
  pessoas: Array<{
    nome: string; contas: number; venda: string | null; cancelado: { valor: string; percentual: number | null; fora: boolean };
    descontos: { valor: string }; cortesias: { valor: string }; quantasAcoes: number; acoes: Array<{ quem: string; motivo: string }>;
  }>;
};

const uid = () => randomUUID();
const SO_VER = { ver: true, criar: false, editar: false, excluir: false, aprovar: false, administrar: false };
const centavos = (v: string | null | undefined) => Math.round(Number(v ?? 0) * 100);

export function casosDosNumeros(como: Como, ids: Record<string, string>, pessoas: { leitorId: string }, supervisor: () => { supervisorId: string; pin: string }) {
  describe("números do painel e permissão dos relatórios", () => {
    const c = () => como("caixa");
    const g = () => como("gerente");
    const marca = uid().slice(0, 6);
    let sessao = "";
    let bebida = "";
    let prato = "";
    let dia = "";

    const painel = async (extra = "", quem: "gerente" | "caixa" | "leitor" = "gerente") =>
      (await como(quem).get(`/pdv/relatorios/painel?de=${dia}${extra}`).expect(200)).body as Painel;
    const abrir = async () => (await c().post("/pdv/comandas", { clientId: uid(), sessaoId: sessao }).expect(201)).body as Conta;
    const lancar = async (conta: Conta, ...itens: Array<[string, number]>) => (await c().post(`/pdv/pedidos/${conta.id}/itens`, {
      itens: itens.map(([produtoId, quantidade]) => ({ clientId: uid(), produtoId, quantidade: String(quantidade) })),
    }).expect(201)).body as { itens: Array<{ id: string; produtoId: string }> };
    const pagar = (conta: Conta, forma: string, valor: string, extra: object = {}) =>
      c().post(`/pdv/pedidos/${conta.id}/pagamentos`, { clientId: uid(), forma, valor, ...extra }).expect(201);
    const fechar = (conta: Conta) => c().post(`/pdv/pedidos/${conta.id}/fechar`, { clientId: uid() }).expect(200);
    const motivo = (texto: string) => ({ clientId: uid(), motivo: texto, autorizacao: supervisor() });
    const permitir = async (pessoaId: string, linha: typeof SO_VER) => {
      await prisma.pdvPessoaPermissao.upsert({
        where: { pessoaId_chave: { pessoaId, chave: "pdv-relatorios" } },
        update: linha, create: { pessoaId, chave: "pdv-relatorios", ...linha },
      });
    };

    beforeAll(async () => {
      sessao = (await c().post("/pdv/sessoes", { terminalId: ids.terminal }).expect(201)).body.id;
      const produto = async (nome: string, setor: string, precoBase: string) => {
        const categoriaId = (await g().post("/pdv/cadastros/categorias", { nome: `${nome} ${marca}`, setor }).expect(201)).body.id;
        return (await g().post("/pdv/cadastros/produtos", { nome: `${nome} ${marca}`, categoriaId, precoBase }).expect(201)).body.id as string;
      };
      bebida = await produto("Bebida", "BAR", "10.00");
      prato = await produto("Refeição", "COZINHA", "20.00");
      const turno = await prisma.turnoCaixa.findFirstOrThrow({ where: { status: "ABERTO" }, select: { dataOperacional: true } });
      dia = diaDaColuna(turno.dataOperacional);
    });

    test("um dia com desconto, cortesia, troco, junção, divisão e cancelamento: os números fecham", async () => {
      const antes = await painel();

      // A: cortesia na bebida, 10% de desconto e dinheiro com troco.
      const a = await abrir();
      const itensA = (await lancar(a, [prato, 1], [bebida, 1])).itens;
      await c().post(`/pdv/itens/${itensA.find((i) => i.produtoId === bebida)!.id}/cortesia`, { ...motivo("aniversário"), cortesia: true }).expect(200);
      await c().post(`/pdv/pedidos/${a.id}/desconto`, { ...motivo("cliente frequente"), tipo: "PERCENTUAL", valor: "10" }).expect(200);
      await pagar(a, "DINHEIRO", "50.00");
      await fechar(a);

      // B: três pessoas informadas, um item cancelado, sem a taxa e com acréscimo.
      const b = await abrir();
      await c().post(`/pdv/comandas/${b.comanda.id}/pessoas`, { clientId: uid(), pessoas: 3 }).expect(200);
      const itensB = (await lancar(b, [prato, 2], [bebida, 1])).itens;
      await c().post(`/pdv/itens/${itensB.find((i) => i.produtoId === bebida)!.id}/cancelar`, motivo("pediu errado")).expect(200);
      await c().post(`/pdv/pedidos/${b.id}/taxa`, { ...motivo("reclamou do atendimento"), removida: true }).expect(200);
      await c().post(`/pdv/pedidos/${b.id}/acrescimo`, { clientId: uid(), valor: "3.90", motivo: "embalagem" }).expect(200);
      await pagar(b, "DEBITO", "43.90");
      await fechar(b);

      // C e D: duas contas juntadas numa só.
      const [cc, d] = [await abrir(), await abrir()];
      await lancar(cc, [bebida, 1]);
      await lancar(d, [prato, 1]);
      await g().post(`/pdv/comandas/${cc.comanda.id}/juntar`, { clientId: uid(), origemId: d.comanda.id, motivo: "mesmo cliente" }).expect(200);
      await pagar(cc, "PIX_ESTATICO", "33.00");
      await fechar(cc);

      // G: dividida em duas partes; vale uma conta.
      const gg = await abrir();
      await lancar(gg, [prato, 1]);
      const partes = (await c().post(`/pdv/pedidos/${gg.id}/dividir`, { clientId: uid(), pessoas: 2 }).expect(200)).body.divisao.partes as Array<{ id: string; total: string }>;
      for (const parte of partes) {
        await pagar(gg, "PIX_ESTATICO", parte.total, { parteId: parte.id });
        await c().post(`/pdv/pedidos/${gg.id}/partes/${parte.id}/fechar`, { clientId: uid() }).expect(200);
      }

      // E fica aberta; F é cancelada antes de pagar.
      const e = await abrir();
      await lancar(e, [prato, 1]);
      const f = await abrir();
      await lancar(f, [prato, 1]);
      await c().post(`/pdv/pedidos/${f.id}/cancelar`, motivo("cliente desistiu")).expect(200);

      const depois = await painel();
      const delta = (ler: (p: Painel) => string | number | null) => centavos(String(ler(depois))) - centavos(String(ler(antes)));
      const conta = (ler: (p: Painel) => number) => ler(depois) - ler(antes);

      expect(delta((p) => p.vendas.bruto)).toBe(12000);
      expect(delta((p) => p.vendas.cortesias.valor)).toBe(1000);
      expect(delta((p) => p.vendas.descontos.valor)).toBe(200);
      expect(delta((p) => p.vendas.acrescimos.valor)).toBe(390);
      expect(delta((p) => p.vendas.liquido)).toBe(11190);
      expect(delta((p) => p.vendas.taxaServico)).toBe(700);
      expect(delta((p) => p.vendas.taxaRemovida.valor)).toBe(400);
      expect(delta((p) => p.vendas.total)).toBe(11890);
      expect(conta((p) => p.vendas.taxaRemovida.contas)).toBe(1);
      expect(conta((p) => p.vendas.descontos.contas)).toBe(1);
      expect(conta((p) => p.vendas.cortesias.itens)).toBe(1);

      expect(conta((p) => p.contas)).toBe(4);
      // Balcão conta como informado (P3): A 1, B 3, a junção soma 2 e a dividida segue 1.
      expect(conta((p) => p.clientesInformados.contas)).toBe(4);
      expect(conta((p) => p.clientesInformados.pessoas)).toBe(7);
      expect(conta((p) => p.clientes)).toBe(7);

      expect(conta((p) => p.cancelamentos.itens.linhas)).toBe(2);
      expect(delta((p) => p.cancelamentos.itens.valor)).toBe(3000);
      expect(delta((p) => p.cancelamentos.valor)).toBe(3000);
      expect(conta((p) => p.cancelamentos.contas)).toBe(1);

      expect(conta((p) => p.emAberto.contas)).toBe(1);
      expect(delta((p) => p.emAberto.valor)).toBe(2200);

      const forma = (p: Painel, nome: string) => centavos(p.formas.find((x) => x.forma === nome)?.valor);
      expect(forma(depois, "DINHEIRO") - forma(antes, "DINHEIRO")).toBe(2000);
      expect(forma(depois, "DEBITO") - forma(antes, "DEBITO")).toBe(4390);
      expect(forma(depois, "PIX_ESTATICO") - forma(antes, "PIX_ESTATICO")).toBe(5500);

      const setor = (p: Painel, nome: string) => p.setores.find((x) => x.setor === nome);
      expect(centavos(setor(depois, "BAR")?.valor) - centavos(setor(antes, "BAR")?.valor)).toBe(1000);
      expect(centavos(setor(depois, "COZINHA")?.valor) - centavos(setor(antes, "COZINHA")?.valor)).toBe(10190);
      expect(Number(setor(depois, "BAR")!.unidades) - Number(setor(antes, "BAR")?.unidades ?? 0)).toBe(2);

      // No dia inteiro: o total cobrado é a soma das formas e os setores somam o líquido.
      const { vendas } = depois;
      expect(depois.formas.reduce((s, x) => s + centavos(x.valor), 0)).toBe(centavos(vendas.total));
      expect(depois.setores.reduce((s, x) => s + centavos(x.valor), 0)).toBe(centavos(vendas.liquido));
      expect(centavos(vendas.liquido) + centavos(vendas.taxaServico)).toBe(centavos(vendas.total));
      expect(centavos(vendas.bruto) - centavos(vendas.descontos.valor) - centavos(vendas.cortesias.valor) + centavos(vendas.acrescimos.valor)).toBe(centavos(vendas.liquido));
      expect(centavos(depois.ticketConta)).toBe(Math.round(centavos(vendas.liquido) / depois.contas));
    });

    test("o resumo do turno usa o mesmo cálculo do painel", async () => {
      const turno = await prisma.turnoCaixa.findFirstOrThrow({ where: { status: "ABERTO" } });
      const [doPainel, doResumo, daTela] = await Promise.all([
        painel(`&turno=${turno.numero}`),
        dadosDoTurno(turno.id),
        g().get(`/pdv/turno/${turno.id}/resumo`).expect(200),
      ]);
      expect(doResumo.vendido.toFixed(2)).toBe(doPainel.vendas.total);
      expect(daTela.body.totalVendido).toBe(doPainel.vendas.total);
      expect(doResumo.contas).toBe(doPainel.contas);
      expect(daTela.body.pedidosFechados).toBe(doPainel.contas);
      expect(daTela.body.pedidosAbertos).toBe(doPainel.emAberto.contas);
      expect(doResumo.taxaServico.toFixed(2)).toBe(doPainel.vendas.taxaServico);
      expect(doResumo.cortesias.valor.toFixed(2)).toBe(doPainel.vendas.cortesias.valor);
      expect(doResumo.descontos.valor.toFixed(2)).toBe(doPainel.vendas.descontos.valor);
      expect(doResumo.contasCanceladas).toBe(doPainel.cancelamentos.contas);
      expect(doResumo.itensCancelados).toBe(doPainel.cancelamentos.itens.linhas + doPainel.cancelamentos.perdas.linhas);
      expect(Object.fromEntries(doResumo.porForma.map(([forma, valor]) => [forma, valor.toFixed(2)])))
        .toEqual(Object.fromEntries(doPainel.formas.map((x) => [x.forma, x.valor])));
    });

    test("conta cancelada depois de paga sai das vendas e entra nos cancelamentos", async () => {
      const conta = await abrir();
      await lancar(conta, [prato, 1]);
      await pagar(conta, "PIX_ESTATICO", "22.00");
      await fechar(conta);
      const antes = await painel();
      // Como o cancelamento da NFC-e deixa a conta: cancelada, itens ativos e o ajuste na trilha.
      await prisma.pdvPedido.update({ where: { id: conta.id }, data: { status: "CANCELADO" } });
      await prisma.pdvAjusteAuditoria.create({ data: { clientId: uid(), tipo: "CANCELAMENTO_NOTA", pedidoId: conta.id, turnoId: conta.turno.id, motivo: "nota cancelada", usuarioId: supervisor().supervisorId, operadorId: supervisor().supervisorId } });
      const depois = await painel();
      expect(depois.contas - antes.contas).toBe(-1);
      expect(centavos(depois.vendas.bruto) - centavos(antes.vendas.bruto)).toBe(-2000);
      expect(depois.cancelamentos.contasPagas.contas - antes.cancelamentos.contasPagas.contas).toBe(1);
      expect(centavos(depois.cancelamentos.contasPagas.valor) - centavos(antes.cancelamentos.contasPagas.valor)).toBe(2000);
      expect(centavos(depois.cancelamentos.valor) - centavos(antes.cancelamentos.valor)).toBe(2000);
    });

    test("quem só vê os relatórios recebe o aviso ao vivo, que não traz dado", async () => {
      const linhas = await prisma.pdvPessoaPermissao.findMany({ where: { pessoaId: pessoas.leitorId } });
      await permitir(pessoas.leitorId, SO_VER);
      const semVender = { ...SO_VER, ver: false };
      await prisma.pdvPessoaPermissao.upsert({ where: { pessoaId_chave: { pessoaId: pessoas.leitorId, chave: "pdv" } }, update: semVender, create: { pessoaId: pessoas.leitorId, chave: "pdv", ...semVender } });
      // É um fluxo sem fim: pede num servidor de verdade, lê o status e derruba a conexão.
      como("leitor"); // quem está logado
      const servidor = app.listen(0);
      const parar = new AbortController();
      try {
        const { port } = servidor.address() as AddressInfo;
        const resposta = await fetch(`http://127.0.0.1:${port}/pdv/ao-vivo`, { headers: { Authorization: "Bearer x" }, signal: parar.signal });
        expect(resposta.status).toBe(200);
      } finally {
        parar.abort();
        servidor.closeAllConnections();
        servidor.close();
      }
      await como("leitor").get("/pdv/mapa").expect(403);
      // Volta como estava para os casos seguintes.
      await prisma.pdvPessoaPermissao.deleteMany({ where: { pessoaId: pessoas.leitorId, chave: { in: ["pdv", "pdv-relatorios"] } } });
      await prisma.pdvPessoaPermissao.createMany({ data: linhas.filter((l) => l.chave === "pdv" || l.chave === "pdv-relatorios") });
    });

    test("sem data, abre no dia do turno aberto; conta pedida e a mais antiga aparecem em aberto", async () => {
      const semData = (await g().get("/pdv/relatorios/painel").expect(200)).body as Painel;
      expect(semData.periodo).toMatchObject({ de: dia, ate: dia });
      expect(semData.turnoAberto).toMatchObject({ dia });
      expect(semData).toHaveProperty("loja");
      expect(semData.hoje).toMatch(/^\d{4}-\d{2}-\d{2}$/);

      const antes = await painel();
      const conta = await abrir();
      await lancar(conta, [prato, 1]);
      await prisma.pdvComanda.update({ where: { id: conta.comanda.id }, data: { status: "CONTA_PEDIDA", abertaEm: new Date("2000-01-01T12:00:00Z") } });
      const depois = await painel();
      expect(depois.emAberto.contaPedida - antes.emAberto.contaPedida).toBe(1);
      expect(depois.emAberto.abertaDesde).toBe("2000-01-01T12:00:00.000Z");
      await c().post(`/pdv/pedidos/${conta.id}/cancelar`, motivo("fim do teste")).expect(200);
    });

    test("filtros: tipo da conta, turno sem venda e período inválido", async () => {
      const [todos, mesas, comandas, balcao] = await Promise.all([painel(), painel("&tipo=MESA"), painel("&tipo=COMANDA"), painel("&tipo=BALCAO")]);
      expect(mesas.contas + comandas.contas + balcao.contas).toBe(todos.contas);
      expect(centavos(mesas.vendas.total) + centavos(comandas.vendas.total) + centavos(balcao.vendas.total)).toBe(centavos(todos.vendas.total));
      const vazio = (await g().get("/pdv/relatorios/painel?de=2000-01-01&ate=2000-01-31").expect(200)).body as Painel;
      expect(vazio.emAberto).toBeNull();
      expect(vazio).toMatchObject({ contas: 0, ticketConta: null, ticketCliente: null, formas: [], setores: [] });
      await g().get(`/pdv/relatorios/painel?de=${dia}&ate=2000-01-01`).expect(400);
      await g().get("/pdv/relatorios/painel?de=2024-01-01&ate=2025-06-01").expect(400);
      await g().get(`/pdv/relatorios/painel?de=${dia}&tipo=OUTRO`).expect(400);
    });

    test("pagamentos: os totais fecham com o total cobrado e a lista filtra por forma", async () => {
      const resposta = (await g().get(`/pdv/relatorios/pagamentos?de=${dia}`).expect(200)).body as Pagamentos;
      const vendas = (await g().get(`/pdv/relatorios/vendas?de=${dia}`).expect(200)).body as Vendas;
      expect(resposta.total).toBe(vendas.vendas.total);
      expect(resposta.totais.reduce((n, f) => n + centavos(f.valor), 0)).toBe(centavos(vendas.vendas.total));
      expect(resposta.pagamentos.length).toBeGreaterThan(0);
      const pix = (await g().get(`/pdv/relatorios/pagamentos?de=${dia}&forma=PIX_ESTATICO&limite=1`).expect(200)).body as Pagamentos;
      expect(pix.pagamentos).toHaveLength(1);
      expect(pix.pagamentos[0].forma).toBe("PIX_ESTATICO");
      expect(pix.quantos).toBeGreaterThan(1);
      const antes = await prisma.pdvAuditoria.count({ where: { acao: "PDV_CSV_PAGAMENTOS" } });
      const csv = (await g().get(`/pdv/relatorios/pagamentos/csv?de=${dia}`).expect(200)).body as { arquivo: string; conteudo: string };
      expect(csv.arquivo).toBe(`pagamentos-${dia}-a-${dia}.csv`);
      expect(csv.conteudo.split("\r\n")[0]).toContain("Dia;Hora;Turno;Caixa");
      expect(csv.conteudo.trim().split("\r\n")).toHaveLength(resposta.quantos + 1);
      expect(await prisma.pdvAuditoria.count({ where: { acao: "PDV_CSV_PAGAMENTOS" } })).toBe(antes + 1);
    });

    test("cancelamentos: os quadros são os de Vendas e a lista diz quem fez e por quê", async () => {
      const resposta = (await g().get(`/pdv/relatorios/cancelamentos?de=${dia}`).expect(200)).body as Cancelamentos;
      const vendas = (await g().get(`/pdv/relatorios/vendas?de=${dia}`).expect(200)).body as Vendas;
      expect(resposta.quadros.antes.valor).toBe(vendas.cancelamentos.itens.valor);
      expect(resposta.quadros.desconto.valor).toBe(vendas.vendas.descontos.valor);
      expect(resposta.quadros.cortesia.itens).toBe(vendas.vendas.cortesias.itens);
      expect(resposta.quantas).toBe(resposta.quadros.acoes);
      expect(resposta.quadros.conta.pagas + resposta.quadros.conta.semPagar).toBe(vendas.cancelamentos.contas);
      const cortesias = (await g().get(`/pdv/relatorios/cancelamentos?de=${dia}&acao=CORTESIA`).expect(200)).body as Cancelamentos;
      expect(cortesias.acoes.every((a) => a.tipos.includes("CORTESIA"))).toBe(true);
      expect(cortesias.acoes.find((a) => a.motivo === "aniversário")).toMatchObject({ valor: "10.00" });
      expect(resposta.acoes.find((a) => a.motivo === "cliente desistiu")).toMatchObject({ titulo: "Conta cancelada sem pagar" });
      expect(resposta.acoes.every((a) => a.quem && a.motivo)).toBe(true);
    });

    test("pagamentos e cancelamentos pedem a permissão de aprovar, e o caixa aberto esconde os pagamentos", async () => {
      await permitir(pessoas.leitorId, SO_VER);
      const rotas = ["pagamentos", "pagamentos/csv", "cancelamentos"];
      for (const rota of rotas) await como("leitor").get(`/pdv/relatorios/${rota}?de=${dia}`).expect(403);
      expect((await como("leitor").get("/pdv/relatorios/acesso").expect(200)).body).toEqual({ detalhar: false });
      await permitir(pessoas.leitorId, { ...SO_VER, aprovar: true });
      expect((await como("leitor").get("/pdv/relatorios/acesso").expect(200)).body).toEqual({ detalhar: true });
      const oculto = (await como("leitor").get(`/pdv/relatorios/pagamentos?de=${dia}`).expect(200)).body as Pagamentos;
      expect(oculto).toMatchObject({ valoresOcultos: true, total: null, totais: [], pagamentos: [], quantos: 0, foraDasVendas: null });
      await como("leitor").get(`/pdv/relatorios/pagamentos/csv?de=${dia}`).expect(403);
      const semValor = (await como("leitor").get(`/pdv/relatorios/cancelamentos?de=${dia}`).expect(200)).body as {
        quadros: { taxa: { valor: string | null }; estorno: { valor: string | null }; desconto: { valor: string | null } };
        acoes: Array<{ tipos: string[]; valor: string | null }>;
      };
      expect(semValor.quadros.taxa.valor).toBeNull();
      expect(semValor.quadros.estorno.valor).toBeNull();
      expect(semValor.quadros.desconto.valor).not.toBeNull();
      expect(semValor.acoes.every((a) => (a.valor === null) === (a.tipos.length === 0 || a.tipos.includes("TAXA") || a.tipos.includes("ESTORNO")))).toBe(true);
      await permitir(pessoas.leitorId, SO_VER);
    });

    test("atendentes: as somas por pessoa fecham com Vendas, em ordem alfabética e só para quem aprova", async () => {
      const resposta = (await g().get(`/pdv/relatorios/atendentes?de=${dia}`).expect(200)).body as Atendentes;
      const vendas = (await g().get(`/pdv/relatorios/vendas?de=${dia}`).expect(200)).body as Vendas;
      const soma = (ler: (p: Atendentes["pessoas"][number]) => string | null) => resposta.pessoas.reduce((n, p) => n + centavos(ler(p) ?? "0"), 0);
      expect(soma((p) => p.venda)).toBe(centavos(vendas.vendas.liquido));
      expect(soma((p) => p.descontos.valor)).toBe(centavos(vendas.vendas.descontos.valor));
      expect(soma((p) => p.cortesias.valor)).toBe(centavos(vendas.vendas.cortesias.valor));
      expect(soma((p) => p.cancelado.valor)).toBe(centavos(vendas.cancelamentos.valor));
      expect(resposta.pessoas.map((p) => p.nome)).toEqual([...resposta.pessoas.map((p) => p.nome)].sort((a, b) => a.localeCompare(b, "pt-BR")));
      const comAcoes = resposta.pessoas.find((p) => p.quantasAcoes > 0)!;
      expect(comAcoes.acoes.every((a) => a.quem === comAcoes.nome && a.motivo)).toBe(true);
      expect(resposta.pessoas.filter((p) => p.contas < 20).every((p) => !p.cancelado.fora)).toBe(true);

      await permitir(pessoas.leitorId, SO_VER);
      await como("leitor").get(`/pdv/relatorios/atendentes?de=${dia}`).expect(403);
      await permitir(pessoas.leitorId, { ...SO_VER, aprovar: true });
      const oculto = (await como("leitor").get(`/pdv/relatorios/atendentes?de=${dia}`).expect(200)).body as Atendentes;
      expect(oculto.valoresOcultos).toBe(true);
      expect(oculto.normal.cancelado).toBeNull();
      expect(oculto.pessoas.every((p) => p.venda === null && p.cancelado.percentual === null && !p.cancelado.fora)).toBe(true);
      await permitir(pessoas.leitorId, SO_VER);
    });

    test("atendentes: com filtro de tipo, o cancelamento e a cortesia seguem o item que mudou de conta", async () => {
      const mesaId = (await g().post("/pdv/cadastros/mesas", { numero: 71 }).expect(201)).body.id;
      const mesa = (await c().post("/pdv/comandas", { clientId: uid(), sessaoId: sessao, mesaId }).expect(201)).body as Conta;
      await lancar(mesa, [prato, 1]);
      const balcao = await abrir();
      const itens = (await lancar(balcao, [prato, 1], [bebida, 1])).itens;
      await c().post(`/pdv/itens/${itens.find((i) => i.produtoId === bebida)!.id}/cortesia`, { ...motivo("brinde"), cortesia: true }).expect(200);
      await c().post(`/pdv/itens/${itens.find((i) => i.produtoId === prato)!.id}/cancelar`, motivo("pediu errado")).expect(200);
      await g().post(`/pdv/comandas/${mesa.comanda.id}/juntar`, { clientId: uid(), origemId: balcao.comanda.id, motivo: "sentou na mesa" }).expect(200);
      await pagar(mesa, "PIX_ESTATICO", "22.00");
      await fechar(mesa);

      for (const tipo of ["MESA", "BALCAO"]) {
        const resposta = (await g().get(`/pdv/relatorios/atendentes?de=${dia}&tipo=${tipo}`).expect(200)).body as Atendentes;
        const vendas = (await g().get(`/pdv/relatorios/vendas?de=${dia}&tipo=${tipo}`).expect(200)).body as Vendas;
        const soma = (ler: (p: Atendentes["pessoas"][number]) => string) => resposta.pessoas.reduce((n, p) => n + centavos(ler(p)), 0);
        expect(soma((p) => p.cortesias.valor)).toBe(centavos(vendas.vendas.cortesias.valor));
        expect(soma((p) => p.cancelado.valor)).toBe(centavos(vendas.cancelamentos.valor));
      }
    });

    test("atendentes: cancelar item que outra pessoa lançou soma no total, mas não entra na taxa", async () => {
      const doCaixa = async () => ((await g().get(`/pdv/relatorios/atendentes?de=${dia}`).expect(200)).body as Atendentes)
        .pessoas.find((p) => p.nome === "Operador de caixa")!;
      const antes = await doCaixa();
      const [item] = (await lancar(await abrir(), [prato, 1])).itens;
      const { operadorId } = await prisma.pdvItemPedido.findUniqueOrThrow({ where: { id: item.id } });
      const outra = await prisma.user.findFirstOrThrow({ where: { id: { not: operadorId } } });
      await prisma.pdvItemPedido.update({ where: { id: item.id }, data: { operadorId: outra.id } });
      await c().post(`/pdv/itens/${item.id}/cancelar`, motivo("lançado errado")).expect(200);
      const depois = await doCaixa();
      // Um teste adiante exige que tudo tenha sido lançado pelo caixa.
      await prisma.pdvItemPedido.update({ where: { id: item.id }, data: { operadorId } });
      expect(centavos(depois.cancelado.valor) - centavos(antes.cancelado.valor)).toBe(2000);
      expect(depois.cancelado.percentual).toBe(antes.cancelado.percentual);
    });

    test("produtos: o total e os grupos fecham com as vendas, e o parado aparece", async () => {
      const categoriaId = (await g().post("/pdv/cadastros/categorias", { nome: `Parados ${marca}`, setor: "COZINHA" }).expect(201)).body.id;
      const parado = (await g().post("/pdv/cadastros/produtos", { nome: `Parado ${marca}`, categoriaId, precoBase: "9.00" }).expect(201)).body.id as string;
      const resposta = (await g().get(`/pdv/relatorios/produtos?de=${dia}`).expect(200)).body as Produtos;
      const vendas = (await g().get(`/pdv/relatorios/vendas?de=${dia}`).expect(200)).body as Vendas;
      expect(resposta.total).toBe(vendas.vendas.liquido);
      const somaDe = (lista: Array<{ valor: string | null }>) => lista.reduce((n, i) => n + centavos(i.valor), 0);
      expect(somaDe(resposta.produtos)).toBe(centavos(vendas.vendas.liquido));
      expect(somaDe(resposta.grupos)).toBe(centavos(vendas.vendas.liquido));
      const doPrato = resposta.produtos.find((p) => p.id === prato)!;
      expect(doPrato).toMatchObject({ nome: `Refeição ${marca}`, grupo: `Refeição ${marca}`, unidade: "UN" });
      expect(Number(doPrato.quantidade)).toBeGreaterThanOrEqual(1);
      expect(resposta.grupos.find((x) => x.nome === `Refeição ${marca}`)!.produtos.map((p) => p.id)).toEqual([prato]);
      const valores = resposta.produtos.map((p) => centavos(p.valor));
      expect(valores).toEqual([...valores].sort((a, b) => b - a));
      expect(resposta.quaseNaoVendem.produtos.find((p) => p.id === parado)).toMatchObject({ quantidade: "0", novo: true, unidade: "UN" });
    });

    test("produtos: com caixa aberto, quem não confere vê quantidades sem os valores", async () => {
      await como("estoque").get("/pdv/relatorios/produtos").expect(403);
      await permitir(pessoas.leitorId, SO_VER);
      const restrito = (await como("leitor").get(`/pdv/relatorios/produtos?de=${dia}`).expect(200)).body as Produtos;
      expect(restrito.valoresOcultos).toBe(true);
      expect(restrito.total).toBeNull();
      expect([...restrito.produtos, ...restrito.grupos].every((p) => p.valor === null)).toBe(true);
      expect(restrito.grupos.flatMap((x) => x.produtos).every((p) => p.valor === null && p.parte === null)).toBe(true);
      const quantidades = restrito.produtos.map((p) => Number(p.quantidade));
      expect(quantidades).toEqual([...quantidades].sort((a, b) => b - a));
    });

    test("vendas: o período fecha com o painel e as séries somam o mesmo líquido", async () => {
      const resposta = (await g().get(`/pdv/relatorios/vendas?de=${dia}`).expect(200)).body as Vendas;
      const doPainel = await painel();
      expect(resposta.vendas).toEqual(doPainel.vendas);
      expect(resposta).toMatchObject({ periodo: { de: dia, ate: dia }, contas: doPainel.contas, caixaAbertoDesde: null });
      for (const serie of [resposta.porDia, resposta.porDiaDaSemana, resposta.porHora]) {
        expect(serie.reduce((n, p) => n + centavos(p.liquido), 0)).toBe(centavos(resposta.vendas.liquido));
        expect(serie.reduce((n, p) => n + p.contas, 0)).toBe(resposta.contas);
        expect(serie.reduce((n, p) => n + p.clientes, 0)).toBe(resposta.clientesInformados.pessoas);
      }
      expect(resposta.porDia.map((p) => p.dia)).toEqual([dia]);
      expect(resposta.porDiaDaSemana).toMatchObject([{ semana: new Date(`${dia}T12:00:00Z`).getUTCDay(), dias: 1 }]);
      // Sem data, o mês até o dia do turno aberto.
      const mes = (await g().get("/pdv/relatorios/vendas").expect(200)).body as Vendas;
      expect(mes.periodo).toMatchObject({ de: `${dia.slice(0, 8)}01`, ate: dia });
    });

    test("vendas: com caixa aberto no período, quem não confere recebe as contas sem os valores", async () => {
      await como("estoque").get("/pdv/relatorios/vendas").expect(403);
      await permitir(pessoas.leitorId, SO_VER);
      const restrito = (await como("leitor").get(`/pdv/relatorios/vendas?de=${dia}`).expect(200)).body as Vendas;
      expect(restrito).toMatchObject({ valoresOcultos: true, caixaAbertoDesde: dia, formas: [] });
      expect(restrito.vendas).toMatchObject({ bruto: null, liquido: null, total: null });
      for (const serie of [restrito.porDia, restrito.porDiaDaSemana, restrito.porHora]) {
        expect(serie.every((p) => p.liquido === null)).toBe(true);
        expect(serie.reduce((n, p) => n + p.contas, 0)).toBe(restrito.contas);
      }
      expect(restrito).not.toHaveProperty("setores");
      expect(restrito).not.toHaveProperty("emAberto");
    });

    test("permissão: sem ela não entra; só ver não vê a diferença de caixa nem os valores com caixa aberto", async () => {
      // O usuário do estoque não tem nada no PDV (nem vira pessoa na instalação).
      await como("estoque").get(`/pdv/relatorios/painel?de=${dia}`).expect(403);

      await permitir(pessoas.leitorId, SO_VER);
      const restrito = await painel("", "leitor");
      expect(restrito.valoresOcultos).toBe(true);
      expect(restrito.diferencaDeCaixa).toBeNull();
      expect(restrito.vendas).toMatchObject({ bruto: null, liquido: null, taxaServico: null, total: null });
      expect(restrito.formas).toEqual([]);
      // 10% do que ficou sem taxa também daria a venda.
      expect(restrito.vendas.taxaRemovida.valor).toBeNull();
      expect(restrito.vendas.taxaRemovida.contas).toBeGreaterThan(0);
      expect(restrito.emAberto.valor).toBeNull();
      expect(restrito.ticketConta).toBeNull();
      expect(restrito.setores.every((s) => s.valor === null)).toBe(true);
      expect(restrito.contas).toBeGreaterThan(0);
      // Período sem caixa aberto: nada a esconder.
      const passado = (await como("leitor").get("/pdv/relatorios/painel?de=2000-01-01").expect(200)).body as Painel;
      expect(passado.valoresOcultos).toBe(false);

      const completo = await painel();
      expect(completo.valoresOcultos).toBe(false);
      expect(completo.diferencaDeCaixa).toMatchObject({ naoContados: expect.any(Number), total: expect.any(String) });
      expect(completo.diferencaDeCaixa!.naoContados).toBeGreaterThan(0);
    });
  });
}
