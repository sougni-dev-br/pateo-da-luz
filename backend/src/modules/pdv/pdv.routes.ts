import { Router, type Request, type Response } from "express";
import type { z } from "zod";

import { parseBody } from "../../shared/validate-body.js";
import { getSessionUser, requestIp } from "../security/security-utils.js";
import {
  listarCadastros, salvarConfiguracao, salvarMesa, salvarModificador, salvarProduto, salvarTabela, salvarTerminal,
} from "./cadastros.service.js";
import { catalogo } from "./catalogo.service.js";
import { abrirComanda, alterarPessoas, juntarComandas, mapa, pedirConta, transferirMesa } from "./comanda.service.js";
import { cancelarItem, editarObservacao, enviarParaProducao, lancarItens, transferirItem } from "./itens.service.js";
import { estornarPagamento, registrarPagamento } from "./pagamento.service.js";
import { ErroDoPdv, type Autor } from "./pdv.erros.js";
import * as s from "./pdv.schema.js";
import { pedidoSerializado } from "./pedido.base.js";
import { aplicarAcrescimo, aplicarDesconto, alterarTaxa, cancelarPedido, fecharPedido, informarConsumidor, preConta } from "./pedido.service.js";
import { definirPin, listarSupervisores, meuPin } from "./supervisao.service.js";
import { abrirSessao, abrirTurno, encerrarSessao, estado, fecharTurno, registrarMovimento, resumoDoTurno, sessaoParaAtender, sessoesAbertas } from "./turno.service.js";

// O módulo de cada prefixo (pdv, pdv-turno, pdv-cadastros, pdv-supervisao) e a ação são conferidos pelo
// requireMenuAccess antes de chegar aqui. O PIN de supervisor é conferido dentro do serviço.
export const pdvRouter = Router();

async function responder(response: Response, status: number, acao: () => Promise<unknown>) {
  try {
    response.status(status).json(await acao());
  } catch (erro) {
    if (!(erro instanceof ErroDoPdv)) throw erro;
    response.status(erro.status).json({ message: erro.message });
  }
}

const autorDe = (userId: string, request: Request): Autor => ({
  userId, ipAddress: requestIp(request), userAgent: String(request.headers["user-agent"] ?? ""), forma: "LOGIN", contaLogadaId: userId,
});

const sessaoDoCabecalho = (request: Request) => {
  const valor = request.headers["x-pdv-sessao"];
  return typeof valor === "string" && s.idValido.test(valor) ? valor : null;
};

async function autorDaSessao(request: Request, response: Response) {
  const user = await getSessionUser(request);
  if (!user) {
    response.status(401).json({ message: "Sessao obrigatoria." });
    return null;
  }
  return autorDe(user.id, request);
}

type Schema<T> = z.ZodType<T, z.ZodTypeDef, unknown>;

/** Escrita: identifica o autor, valida o corpo e executa. */
function escrita<T>(schema: Schema<T>, acao: (dados: T, autor: Autor, request: Request) => Promise<unknown>, status = 200) {
  return async (request: Request, response: Response) => {
    const autor = await autorDaSessao(request, response);
    if (!autor) return;
    const dados = parseBody(schema, request.body ?? {}, response);
    if (!dados) return;
    await responder(response, status, () => acao(dados, autor, request));
  };
}

/**
 * Escrita de atendimento: além do autor e do corpo, exige sessão de terminal válida no cabeçalho X-Pdv-Sessao
 * (aberta, do turno aberto e de quem está operando). Sem ela, 409 com instrução para entrar no terminal.
 */
function atendimento<T>(schema: Schema<T>, acao: (dados: T, autor: Autor, request: Request) => Promise<unknown>, status = 200) {
  return async (request: Request, response: Response) => {
    const autor = await autorDaSessao(request, response);
    if (!autor) return;
    const dados = parseBody(schema, request.body ?? {}, response);
    if (!dados) return;
    await responder(response, status, async () => {
      const sessao = await sessaoParaAtender(sessaoDoCabecalho(request), autor);
      return acao(dados, { ...autor, sessao }, request);
    });
  };
}

function leitura(acao: (autor: Autor, request: Request) => Promise<unknown>) {
  return async (request: Request, response: Response) => {
    const autor = await autorDaSessao(request, response);
    if (!autor) return;
    await responder(response, 200, () => acao(autor, request));
  };
}

const p = (request: Request) => request.params.id;

pdvRouter.param("id", (_request, response, next, id: string) => {
  if (s.idValido.test(id)) next();
  else response.status(404).json({ message: "Registro não encontrado." });
});

// ── Estado, mapa, catálogo ──────────────────────────────────────────────────
pdvRouter.get("/estado", leitura((autor, r) => estado(autor.userId, sessaoDoCabecalho(r))));
pdvRouter.get("/mapa", leitura(() => mapa()));
pdvRouter.get("/catalogo", leitura(() => catalogo()));
pdvRouter.get("/supervisores", leitura((autor) => listarSupervisores(autor.userId)));

// ── Turno e sessão ──────────────────────────────────────────────────────────
pdvRouter.post("/turno/abrir", escrita(s.abrirTurnoSchema, (d, a) => abrirTurno(d, a), 201));
pdvRouter.get("/turno/:id/resumo", leitura((_a, r) => resumoDoTurno(p(r))));
pdvRouter.post("/turno/:id/movimentos", escrita(s.movimentoSchema, (d, a, r) => registrarMovimento(p(r), d, a), 201));
pdvRouter.post("/turno/:id/fechar", escrita(s.fecharTurnoSchema, (d, a, r) => fecharTurno(p(r), d, a)));
pdvRouter.get("/sessoes", leitura((autor) => sessoesAbertas(autor.userId)));
pdvRouter.post("/sessoes", escrita(s.abrirSessaoSchema, (d, a) => abrirSessao(d.terminalId, a), 201));
pdvRouter.post("/sessoes/:id/encerrar", escrita(s.encerrarSessaoSchema, (d, a, r) => encerrarSessao(p(r), d.motivo, a)));

// ── Comandas ────────────────────────────────────────────────────────────────
// Toda escrita de atendimento exige sessão de terminal (X-Pdv-Sessao). Turno, caixa, cadastros e consultas não.
pdvRouter.post("/comandas", atendimento(s.abrirComandaSchema, (d, a) => abrirComanda(d, a), 201));
pdvRouter.post("/comandas/:id/conta", atendimento(s.pedirContaSchema, (d, a, r) => pedirConta(p(r), d.clientId, a)));
pdvRouter.post("/comandas/:id/pessoas", atendimento(s.pessoasSchema, (d, a, r) => alterarPessoas(p(r), d, a)));
pdvRouter.post("/comandas/:id/transferir", atendimento(s.transferirComandaSchema, (d, a, r) => transferirMesa(p(r), d, a)));
pdvRouter.post("/comandas/:id/juntar", atendimento(s.juntarComandasSchema, (d, a, r) => juntarComandas(p(r), d, a)));

// ── Pedido e itens ──────────────────────────────────────────────────────────
pdvRouter.get("/pedidos/:id", leitura((_a, r) => pedidoSerializado(p(r))));
// Pré-conta é POST: imprime e deixa rastro na trilha.
pdvRouter.post("/pedidos/:id/pre-conta", atendimento(s.preContaSchema, (d, a, r) => preConta(p(r), d, a)));
pdvRouter.post("/pedidos/:id/itens", atendimento(s.lancarItensSchema, (d, a, r) => lancarItens(p(r), d.itens, a), 201));
pdvRouter.post("/pedidos/:id/enviar", atendimento(s.enviarSchema, (d, a, r) => enviarParaProducao(p(r), d, a)));
pdvRouter.post("/itens/:id/cancelar", atendimento(s.cancelarItemSchema, (d, a, r) => cancelarItem(p(r), d, a)));
pdvRouter.post("/itens/:id/transferir", atendimento(s.transferirItemSchema, (d, a, r) => transferirItem(p(r), d, a)));
pdvRouter.patch("/itens/:id/observacao", atendimento(s.observacaoSchema, (d, a, r) => editarObservacao(p(r), d, a)));
pdvRouter.post("/pedidos/:id/desconto", atendimento(s.descontoSchema, (d, a, r) => aplicarDesconto(p(r), d, a)));
pdvRouter.post("/pedidos/:id/taxa", atendimento(s.taxaSchema, (d, a, r) => alterarTaxa(p(r), d, a)));
pdvRouter.post("/pedidos/:id/acrescimo", atendimento(s.acrescimoSchema, (d, a, r) => aplicarAcrescimo(p(r), d, a)));
pdvRouter.post("/pedidos/:id/consumidor", atendimento(s.consumidorSchema, (d, a, r) => informarConsumidor(p(r), d, a)));
pdvRouter.post("/pedidos/:id/pagamentos", atendimento(s.pagamentoSchema, (d, a, r) => registrarPagamento(p(r), d, a), 201));
pdvRouter.post("/pedidos/:id/fechar", atendimento(s.fecharPedidoSchema, (d, a, r) => fecharPedido(p(r), d.clientId, a)));
pdvRouter.post("/pedidos/:id/cancelar", atendimento(s.cancelarPedidoSchema, (d, a, r) => cancelarPedido(p(r), d, a)));
pdvRouter.post("/pagamentos/:id/estornar", atendimento(s.estornarPagamentoSchema, (d, a, r) => estornarPagamento(p(r), d, a)));

// ── Supervisão ──────────────────────────────────────────────────────────────
pdvRouter.get("/supervisao/pin", leitura((autor) => meuPin(autor.userId)));
pdvRouter.post("/supervisao/pin", escrita(s.pinSchema, (d, a) => definirPin(d.pin, a)));

// ── Cadastros ───────────────────────────────────────────────────────────────
pdvRouter.get("/cadastros", leitura(() => listarCadastros()));
pdvRouter.post("/cadastros/produtos", escrita(s.produtoSchema, (d, a) => salvarProduto(null, d, a), 201));
pdvRouter.put("/cadastros/produtos/:id", escrita(s.produtoSchema, (d, a, r) => salvarProduto(p(r), d, a)));
pdvRouter.post("/cadastros/mesas", escrita(s.mesaSchema, (d, a) => salvarMesa(null, d, a), 201));
pdvRouter.put("/cadastros/mesas/:id", escrita(s.mesaSchema, (d, a, r) => salvarMesa(p(r), d, a)));
pdvRouter.post("/cadastros/modificadores", escrita(s.modificadorSchema, (d, a) => salvarModificador(null, d, a), 201));
pdvRouter.put("/cadastros/modificadores/:id", escrita(s.modificadorSchema, (d, a, r) => salvarModificador(p(r), d, a)));
pdvRouter.post("/cadastros/tabelas", escrita(s.tabelaPrecoSchema, (d, a) => salvarTabela(null, d, a), 201));
pdvRouter.put("/cadastros/tabelas/:id", escrita(s.tabelaPrecoSchema, (d, a, r) => salvarTabela(p(r), d, a)));
pdvRouter.post("/cadastros/terminais", escrita(s.terminalSchema, (d, a) => salvarTerminal(null, d, a), 201));
pdvRouter.put("/cadastros/terminais/:id", escrita(s.terminalSchema, (d, a, r) => salvarTerminal(p(r), d, a)));
pdvRouter.put("/cadastros/configuracao", escrita(s.configuracaoSchema, (d, a) => salvarConfiguracao(d, a)));
