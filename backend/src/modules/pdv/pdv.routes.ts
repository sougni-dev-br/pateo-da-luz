import { Router, type Request, type Response } from "express";
import type { z } from "zod";

import { parseBody } from "../../shared/validate-body.js";
import { getSessionUser, requestIp } from "../security/security-utils.js";
import {
  criarMesasEmLote, listarCadastros, salvarConfiguracao, salvarMesa, salvarModificador, salvarPontoCaixa, salvarProduto, salvarTabela, salvarTerminal,
} from "./cadastros.service.js";
import {
  aplicarFiscalEmLote, cadastrosFiscais, enviarCertificado, importarTributos, produtosFiscais, salvarCredenciadora, salvarCsc, salvarEmitente,
  salvarFiscalDoProduto,
} from "../fiscal/cadastros.service.js";
import * as fs from "../fiscal/fiscal.schema.js";
import { ligarEmissao, reenviarNotaDaConta } from "../fiscal/emissao/emissao.service.js";
import { dadosDoDanfe } from "../fiscal/emissao/danfe.service.js";
import { catalogo } from "./catalogo.service.js";
import { abrirComanda, alterarPessoas, juntarComandas, mapa, pedirConta, transferirMesa } from "./comanda.service.js";
import { cancelarItem, editarObservacao, enviarParaProducao, lancarItens, transferirItem } from "./itens.service.js";
import { estornarPagamento, registrarPagamento } from "./pagamento.service.js";
import { desfazerDivisao, dividirPedido, fecharParte, informarConsumidorDaParte, redividir } from "./divisao.service.js";
import { ErroDoPdv, type Autor } from "./pdv.erros.js";
import * as s from "./pdv.schema.js";
import { pedidoSerializado } from "./pedido.base.js";
import { aplicarAcrescimo, aplicarDesconto, alterarTaxa, cancelarPedido, fecharPedido, informarConsumidor, preConta } from "./pedido.service.js";
import { gerarPareamento, listarAparelhos, revogarAparelho } from "./aparelho.service.js";
import { definirSenha, gerirSenha, minhaSenha, pessoasDoPdv } from "./senha.service.js";
import { listarSupervisores } from "./supervisao.service.js";
import { abrirMeuCaixa, conferirCaixa, entregarCaixa, listarCaixas, registrarMovimento } from "./caixa.service.js";
import { cuponsDoDia, danfeDoCupom } from "./cupons.service.js";
import { consultarTrilha, historicoDaConta, opcoesDaTrilha, trilhaEmCsv } from "./rastreabilidade.service.js";
import {
  configuracaoDoResumo, enviarResumoDoDia, enviarTeste, enviosDoTurno, reenviarResumoDoTurno, salvarDestinatario, salvarLimiteDeAlerta,
} from "./resumo.service.js";
import { abrirSessao, abrirTurno, encerrarSessao, encerrarVendas, estado, resumoDoTurno, sessaoParaAtender, sessoesAbertas } from "./turno.service.js";

// No /pdv do ERP, o módulo de cada prefixo (pdv, pdv-turno, pdv-cadastros, pdv-supervisao) e a ação são conferidos
// pelo requireMenuAccess antes de chegar aqui. No /pdv-aparelho, pelo middleware do aparelho (pdv.acesso.ts), com a
// permissão da pessoa identificada. A senha do PDV de quem autoriza é conferida dentro do serviço.
export const pdvRouter = Router();

export async function responder(response: Response, status: number, acao: () => Promise<unknown>) {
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

/** O middleware do aparelho já deixa aqui quem foi identificado (com a sessão do aparelho). */
export type RequisicaoDoAparelho = Request & { autorDoPdv?: Autor };

async function autorDaSessao(request: Request, response: Response) {
  const doAparelho = (request as RequisicaoDoAparelho).autorDoPdv;
  if (doAparelho) return doAparelho;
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
      const sessao = await sessaoParaAtender(autor.aparelhoId ? autor.sessao?.id ?? null : sessaoDoCabecalho(request), autor);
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
const parte = (request: Request) => request.params.parteId;

/** Leitura com filtros na query string, validados como um corpo. */
function consulta<T>(schema: Schema<T>, acao: (dados: T, autor: Autor, request: Request, response: Response) => Promise<unknown>) {
  return async (request: Request, response: Response) => {
    const autor = await autorDaSessao(request, response);
    if (!autor) return;
    const dados = parseBody(schema, request.query ?? {}, response);
    if (!dados) return;
    await responder(response, 200, () => acao(dados, autor, request, response));
  };
}

export const validarId = (_request: Request, response: Response, next: () => void, id: string) => {
  if (s.idValido.test(id)) next();
  else response.status(404).json({ message: "Registro não encontrado." });
};
pdvRouter.param("id", validarId);

/**
 * Consultas e atendimento: as mesmas no /pdv do ERP e no aparelho pareado. Turno, sessões, senha própria e
 * cadastros ficam só no ERP nesta fase.
 */
export function registrarAtendimento(router: Router) {
  // ── Estado, mapa, catálogo ────────────────────────────────────────────────
  router.get("/estado", leitura((autor, r) => (autor.aparelhoId
    ? estado({ aparelhoId: autor.aparelhoId }, autor.sessao?.id ?? null)
    : estado({ userId: autor.userId }, sessaoDoCabecalho(r)))));
  router.get("/mapa", leitura(() => mapa()));
  router.get("/catalogo", leitura(() => catalogo()));
  router.get("/supervisores", leitura((autor) => listarSupervisores(autor.userId)));

  // ── Comandas ──────────────────────────────────────────────────────────────
  // Toda escrita de atendimento exige sessão de terminal (X-Pdv-Sessao no ERP; a do aparelho, no aparelho).
  router.post("/comandas", atendimento(s.abrirComandaSchema, (d, a) => abrirComanda(d, a), 201));
  router.post("/comandas/:id/conta", atendimento(s.pedirContaSchema, (d, a, r) => pedirConta(p(r), d.clientId, a)));
  router.post("/comandas/:id/pessoas", atendimento(s.pessoasSchema, (d, a, r) => alterarPessoas(p(r), d, a)));
  router.post("/comandas/:id/transferir", atendimento(s.transferirComandaSchema, (d, a, r) => transferirMesa(p(r), d, a)));
  router.post("/comandas/:id/juntar", atendimento(s.juntarComandasSchema, (d, a, r) => juntarComandas(p(r), d, a)));

  // ── Pedido e itens ────────────────────────────────────────────────────────
  router.get("/pedidos/:id", leitura((_a, r) => pedidoSerializado(p(r))));
  router.get("/pedidos/:id/historico", leitura((a, r) => historicoDaConta(p(r), a)));
  // Pré-conta é POST: imprime e deixa rastro na trilha.
  router.post("/pedidos/:id/pre-conta", atendimento(s.preContaSchema, (d, a, r) => preConta(p(r), d, a)));
  router.post("/pedidos/:id/itens", atendimento(s.lancarItensSchema, (d, a, r) => lancarItens(p(r), d.itens, a), 201));
  router.post("/pedidos/:id/enviar", atendimento(s.enviarSchema, (d, a, r) => enviarParaProducao(p(r), d, a)));
  router.post("/itens/:id/cancelar", atendimento(s.cancelarItemSchema, (d, a, r) => cancelarItem(p(r), d, a)));
  router.post("/itens/:id/transferir", atendimento(s.transferirItemSchema, (d, a, r) => transferirItem(p(r), d, a)));
  router.patch("/itens/:id/observacao", atendimento(s.observacaoSchema, (d, a, r) => editarObservacao(p(r), d, a)));
  router.post("/pedidos/:id/desconto", atendimento(s.descontoSchema, (d, a, r) => aplicarDesconto(p(r), d, a)));
  router.post("/pedidos/:id/taxa", atendimento(s.taxaSchema, (d, a, r) => alterarTaxa(p(r), d, a)));
  router.post("/pedidos/:id/acrescimo", atendimento(s.acrescimoSchema, (d, a, r) => aplicarAcrescimo(p(r), d, a)));
  router.post("/pedidos/:id/consumidor", atendimento(s.consumidorSchema, (d, a, r) => informarConsumidor(p(r), d, a)));
  router.post("/pedidos/:id/pagamentos", atendimento(s.pagamentoSchema, (d, a, r) => registrarPagamento(p(r), d, a), 201));
  router.post("/pedidos/:id/fechar", atendimento(s.fecharPedidoSchema, (d, a, r) => fecharPedido(p(r), d.clientId, a)));
  // Conta paga esperando a nota: consulta a SEFAZ e, se preciso, gera de novo (mesmo número quando a anterior foi recusada).
  router.post("/pedidos/:id/nota/reenviar", atendimento(s.vazioSchema, async (_d, a, r) => {
    await reenviarNotaDaConta(p(r), a);
    return pedidoSerializado(p(r));
  }));
  router.get("/pedidos/:id/nota/danfe", leitura((_a, r) => dadosDoDanfe(p(r))));
  // Conta dividida: cada parte recebe, informa o CPF, fecha e tem a sua nota.
  router.post("/pedidos/:id/dividir", atendimento(s.dividirSchema, (d, a, r) => dividirPedido(p(r), d, a)));
  router.post("/pedidos/:id/divisao/desfazer", atendimento(s.desfazerDivisaoSchema, (d, a, r) => desfazerDivisao(p(r), d, a)));
  router.post("/pedidos/:id/divisao/redividir", atendimento(s.redividirSchema, (d, a, r) => redividir(p(r), d, a)));
  router.post("/pedidos/:id/partes/:parteId/consumidor", atendimento(s.consumidorSchema, (d, a, r) => informarConsumidorDaParte(p(r), parte(r), d, a)));
  router.post("/pedidos/:id/partes/:parteId/fechar", atendimento(s.fecharParteSchema, (d, a, r) => fecharParte(p(r), parte(r), d.clientId, a)));
  router.post("/pedidos/:id/partes/:parteId/nota/reenviar", atendimento(s.vazioSchema, async (_d, a, r) => {
    await reenviarNotaDaConta(p(r), a, parte(r));
    return pedidoSerializado(p(r));
  }));
  router.get("/pedidos/:id/partes/:parteId/nota/danfe", leitura((_a, r) => dadosDoDanfe(p(r), parte(r))));
  router.post("/pedidos/:id/cancelar", atendimento(s.cancelarPedidoSchema, (d, a, r) => cancelarPedido(p(r), d, a)));
  router.post("/pagamentos/:id/estornar", atendimento(s.estornarPagamentoSchema, (d, a, r) => estornarPagamento(p(r), d, a)));
}

/**
 * Caixas do turno: no ERP e no aparelho (lá, com a permissão de quem se identificou). Abrir o caixa, sangria,
 * suprimento e entregar pedem "pdv-turno" criar; conferir pede aprovar (requireMenuAccess e middleware do aparelho).
 */
export function registrarCaixas(router: Router) {
  router.get("/turno/:id/caixas", leitura((a, r) => listarCaixas(p(r), a)));
  router.post("/turno/:id/caixas", escrita(s.abrirCaixaSchema, (d, a, r) => abrirMeuCaixa(p(r), d, a), 201));
  router.post("/turno/:id/movimentos", escrita(s.movimentoSchema, (d, a, r) => registrarMovimento(p(r), d, a), 201));
  router.post("/turno/caixas/:id/entregar", escrita(s.entregarCaixaSchema, (d, a, r) => entregarCaixa(p(r), d, a)));
  router.post("/turno/caixas/:id/conferir", escrita(s.conferirCaixaSchema, (d, a, r) => conferirCaixa(p(r), d, a)));
}

registrarAtendimento(pdvRouter);
registrarCaixas(pdvRouter);

// ── Turno e sessão ──────────────────────────────────────────────────────────
pdvRouter.post("/turno/abrir", escrita(s.abrirTurnoSchema, (d, a) => abrirTurno(d, a), 201));
pdvRouter.get("/turno/:id/resumo", leitura((a, r) => resumoDoTurno(p(r), a)));
pdvRouter.get("/turno/:id/resumo/envios", leitura((_a, r) => enviosDoTurno(p(r))));
pdvRouter.post("/turno/:id/resumo/reenviar", escrita(s.vazioSchema, (_d, a, r) => reenviarResumoDoTurno(p(r), a)));
pdvRouter.post("/turno/dia/:dia/resumo", escrita(s.vazioSchema, async (_d, a, r) => {
  const dia = s.dia.safeParse(r.params.dia);
  if (!dia.success) throw new ErroDoPdv(422, "Dia inválido.");
  return enviarResumoDoDia(dia.data, a);
}));
pdvRouter.post("/turno/:id/encerrar", escrita(s.encerrarVendasSchema, (d, a, r) => encerrarVendas(p(r), d, a)));
pdvRouter.get("/sessoes", leitura((autor) => sessoesAbertas(autor.userId)));
pdvRouter.post("/sessoes", escrita(s.abrirSessaoSchema, (d, a) => abrirSessao(d.terminalId, a), 201));
pdvRouter.post("/sessoes/:id/encerrar", escrita(s.encerrarSessaoSchema, (d, a, r) => encerrarSessao(p(r), d.motivo, a)));

// ── Rastreabilidade (pdv-turno ver) ─────────────────────────────────────────
// Caixa › Cupons: NFC-e do dia e reimpressão (permissão do turno do caixa).
pdvRouter.get("/turno/cupons", consulta(s.cuponsSchema, (d) => cuponsDoDia(d.dia)));
pdvRouter.get("/turno/cupons/:id/danfe", leitura((_a, r) => danfeDoCupom(p(r))));
pdvRouter.get("/turno/rastreabilidade", consulta(s.paginaTrilhaSchema, (d, a) => consultarTrilha(d, a)));
pdvRouter.get("/turno/rastreabilidade/opcoes", consulta(s.filtroTrilhaSchema, (d) => {
  if (!d.dia) throw new ErroDoPdv(422, "Escolha o dia.");
  return opcoesDaTrilha(d.dia);
}));
pdvRouter.get("/turno/rastreabilidade/csv", async (request, response) => {
  const autor = await autorDaSessao(request, response);
  if (!autor) return;
  const dados = parseBody(s.filtroTrilhaSchema, request.query ?? {}, response);
  if (!dados) return;
  try {
    const csv = await trilhaEmCsv(dados, autor);
    response.setHeader("Content-Type", "text/csv; charset=utf-8");
    response.setHeader("Content-Disposition", `attachment; filename="pdv-rastreabilidade-${dados.dia ?? "turno"}.csv"`);
    response.status(200).send(csv);
  } catch (erro) {
    if (!(erro instanceof ErroDoPdv)) throw erro;
    response.status(erro.status).json({ message: erro.message });
  }
});

// ── Senha do PDV (a própria) ────────────────────────────────────────────────
pdvRouter.get("/senha", leitura((autor) => minhaSenha(autor.userId)));
pdvRouter.post("/senha", escrita(s.senhaSchema, (d, a) => definirSenha(d.senha, a)));

// ── Cadastros ───────────────────────────────────────────────────────────────
pdvRouter.get("/cadastros", leitura(() => listarCadastros()));
pdvRouter.post("/cadastros/produtos", escrita(s.produtoSchema, (d, a) => salvarProduto(null, d, a), 201));
pdvRouter.put("/cadastros/produtos/:id", escrita(s.produtoSchema, (d, a, r) => salvarProduto(p(r), d, a)));
pdvRouter.post("/cadastros/mesas", escrita(s.mesaSchema, (d, a) => salvarMesa(null, d, a), 201));
pdvRouter.post("/cadastros/mesas/lote", escrita(s.loteDeMesasSchema, (d, a) => criarMesasEmLote(d, a), 201));
pdvRouter.put("/cadastros/mesas/:id", escrita(s.mesaSchema, (d, a, r) => salvarMesa(p(r), d, a)));
pdvRouter.post("/cadastros/modificadores", escrita(s.modificadorSchema, (d, a) => salvarModificador(null, d, a), 201));
pdvRouter.put("/cadastros/modificadores/:id", escrita(s.modificadorSchema, (d, a, r) => salvarModificador(p(r), d, a)));
pdvRouter.post("/cadastros/tabelas", escrita(s.tabelaPrecoSchema, (d, a) => salvarTabela(null, d, a), 201));
pdvRouter.put("/cadastros/tabelas/:id", escrita(s.tabelaPrecoSchema, (d, a, r) => salvarTabela(p(r), d, a)));
pdvRouter.post("/cadastros/terminais", escrita(s.terminalSchema, (d, a) => salvarTerminal(null, d, a), 201));
pdvRouter.put("/cadastros/terminais/:id", escrita(s.terminalSchema, (d, a, r) => salvarTerminal(p(r), d, a)));
pdvRouter.post("/cadastros/pontos-caixa", escrita(s.pontoCaixaSchema, (d, a) => salvarPontoCaixa(null, d, a), 201));
pdvRouter.put("/cadastros/pontos-caixa/:id", escrita(s.pontoCaixaSchema, (d, a, r) => salvarPontoCaixa(p(r), d, a)));
pdvRouter.get("/cadastros/resumo", leitura((a) => configuracaoDoResumo(a)));
pdvRouter.post("/cadastros/resumo/destinatarios", escrita(s.destinatarioSchema, (d, a) => salvarDestinatario(null, d, a), 201));
pdvRouter.put("/cadastros/resumo/destinatarios/:id", escrita(s.destinatarioSchema, (d, a, r) => salvarDestinatario(p(r), d, a)));
pdvRouter.post("/cadastros/resumo/destinatarios/:id/teste", escrita(s.vazioSchema, (_d, a, r) => enviarTeste(p(r), a)));
pdvRouter.put("/cadastros/resumo/limite", escrita(s.limiteAlertaSchema, (d, a) => salvarLimiteDeAlerta(d.limiteAlertaDiferenca, a)));
pdvRouter.put("/cadastros/configuracao", escrita(s.configuracaoSchema, (d, a) => salvarConfiguracao(d, a)));

// ── Fiscal (pdv-fiscal): ver lê; o cadastro fiscal do produto é editar; o resto é administrar ──
// Nada aqui emite nota (a emissão é no fechamento da conta; aqui só se liga ou desliga). Certificado, senha e CSC entram cifrados e nunca voltam na resposta.
pdvRouter.get("/fiscal/cadastros", leitura(() => cadastrosFiscais()));
pdvRouter.put("/fiscal/emitente", escrita(fs.emitenteSchema, (d, a) => salvarEmitente(d, a)));
pdvRouter.post("/fiscal/certificado", escrita(fs.certificadoSchema, (d, a) => enviarCertificado(d, a), 201));
pdvRouter.put("/fiscal/csc", escrita(fs.cscSchema, (d, a) => salvarCsc(d, a)));
pdvRouter.get("/fiscal/produtos", consulta(fs.filtroProdutosFiscaisSchema, (d) => produtosFiscais(d)));
pdvRouter.put("/fiscal/produtos/:id", escrita(fs.camposFiscaisSchema, (d, a, r) => salvarFiscalDoProduto(p(r), d, a)));
pdvRouter.post("/fiscal/produtos/aplicar", escrita(fs.aplicarFiscalSchema, (d, a) => aplicarFiscalEmLote(d, a)));
pdvRouter.post("/fiscal/tributos", escrita(fs.tributosSchema, (d, a) => importarTributos(d, a)));
pdvRouter.put("/fiscal/emissao", escrita(fs.emissaoSchema, (d, a) => ligarEmissao(d.emitirNfce, a)));
pdvRouter.post("/fiscal/credenciadoras", escrita(fs.credenciadoraSchema, (d, a) => salvarCredenciadora(null, d, a), 201));
pdvRouter.put("/fiscal/credenciadoras/:id", escrita(fs.credenciadoraSchema, (d, a, r) => salvarCredenciadora(p(r), d, a)));

// ── Pessoas e aparelhos (o serviço exige "pdv-cadastros" administrar) ─────────
pdvRouter.get("/cadastros/pessoas", leitura((autor) => pessoasDoPdv(autor)));
pdvRouter.post("/cadastros/pessoas/:id/senha", escrita(s.gerirSenhaSchema, (d, a, r) => gerirSenha(p(r), d.acao, d.motivo, a)));
pdvRouter.get("/cadastros/aparelhos", leitura((autor) => listarAparelhos(autor)));
pdvRouter.post("/cadastros/terminais/:id/pareamento", escrita(s.vazioSchema, (_d, a, r) => gerarPareamento(p(r), a), 201));
pdvRouter.post("/cadastros/aparelhos/:id/revogar", escrita(s.revogarAparelhoSchema, (d, a, r) => revogarAparelho(p(r), d.motivo, a)));
