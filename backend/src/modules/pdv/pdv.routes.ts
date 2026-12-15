import { Router, type NextFunction, type Request, type Response } from "express";
import type { z } from "zod";

import { parseBody } from "../../shared/validate-body.js";
import {
  criarMesasEmLote, listarCadastros, salvarConfiguracao, salvarMesa, salvarModificador, salvarPontoCaixa, salvarProduto, salvarTabela, salvarTerminal,
} from "./cadastros.service.js";
import { salvarCategoria } from "./categorias.service.js";
import {
  aplicarFiscalEmLote, cadastrosFiscais, enviarCertificado, importarTributos, produtosFiscais, salvarCredenciadora, salvarCsc, salvarMaquininha, salvarEmitente,
  salvarFiscalDoProduto,
} from "../fiscal/cadastros.service.js";
import * as fs from "../fiscal/fiscal.schema.js";
import { ligarEmissao, reenviarNotaDaConta } from "../fiscal/emissao/emissao.service.js";
import { dadosDoDanfe } from "../fiscal/emissao/danfe.service.js";
import { exportarMes } from "../fiscal/emissao/exportacao.service.js";
import { cancelarNota, registrarOcorrencia } from "../fiscal/emissao/cancelamento.service.js";
import { cancelarPorSubstituicao } from "../fiscal/emissao/substituicao.service.js";
import { catalogo } from "./catalogo.service.js";
import { marcarEsgotado, podeMarcarEsgotado } from "./cadastros.service.js";
import { salvarMotivo } from "./motivos.service.js";
import { abrirComanda, alterarPessoas, juntarComandas, mapa, pedirConta, transferirMesa } from "./comanda.service.js";
import { cancelarItem, editarObservacao, enviarParaProducao, lancarItens, marcarCortesia, transferirItem } from "./itens.service.js";
import { reimprimir, salvarAmbiente, testarAmbiente } from "./producao/producao.service.js";
import { contasParaCorrigir, corrigirPagamento, pagamentosDaConta } from "./correcao.service.js";
import { estornarPagamento, registrarPagamento } from "./pagamento.service.js";
import { ponte } from "./erp/ponte.js";
import { desfazerDivisao, dividirPedido, fecharParte, informarConsumidorDaParte, redividir } from "./divisao.service.js";
import { ErroDoPdv, type Autor } from "./pdv.erros.js";
import * as s from "./pdv.schema.js";
import { pedidoSerializado } from "./pedido.base.js";
import { aplicarAcrescimo, aplicarDesconto, alterarTaxa, cancelarPedido, fecharPedido, informarConsumidor, preConta } from "./pedido.service.js";
import { gerarPareamento, listarAparelhos, revogarAparelho } from "./aparelho.service.js";
import { gerarCodigoDeSenha } from "./codigo-senha.service.js";
import { definirSenha, gerirSenha, minhaSenha } from "./senha.service.js";
import { regraDaRota } from "./permissoes.js";
import { alterarPessoa, contasParaVincular, criarPessoa, desligarOuReligar, listarPessoas, papeis } from "./pessoas.gestao.service.js";
import { abriuOTurnoEPodeFechar, ativoEfetivo, CONTA_SEM_PESSOA, eu, pessoaDaConta, permissoesConfiguradas, SEM_PERMISSOES, CODIGO_SEM_PERMISSOES, temPermissao } from "./pessoas.service.js";
import { listarSupervisores } from "./supervisao.service.js";
import { minhasPreferencias, salvarPreferencias } from "./preferencias.service.js";
import { abrirMeuCaixa, conferirCaixa, entregarCaixa, listarCaixas, registrarMovimento } from "./caixa.service.js";
import { cuponsDoDia, danfeDoCupom, pendenciasFiscais, reenviarCupom, xmlDoCupom } from "./cupons.service.js";
import { refazerConta } from "./refazer.service.js";
import { consultarTrilha, historicoDaConta, opcoesDaTrilha, trilhaEmCsv } from "./rastreabilidade.service.js";
import {
  configuracaoDoResumo, enviarResumoDoDia, enviarTeste, enviosDoTurno, reenviarResumoDoTurno, salvarDestinatario, salvarLimiteDeAlerta,
} from "./resumo.service.js";
import { painel, relatorioDeVendas, relatorioDeProdutos } from "./relatorios/painel.service.js";
import { pagamentosEmCsv, relatorioDeCancelamentos, relatorioDePagamentos } from "./relatorios/conferencia.service.js";
import { relatorioDeAtendentes } from "./relatorios/atendentes.service.js";
import { abrirSessao, abrirTurno, abrirTurnoPeloAtendente, confirmarTurno, encerrarSessao, encerrarVendas, estado, resumoDoTurno, sessaoParaAtender, sessoesAbertas } from "./turno.service.js";
import { copiarTrilhaAoTerminar } from "./trilha.service.js";
import { avisarAoTerminar, fluxoDeMudancas } from "./aovivo.js";

// No /pdv pelo login do ERP, o middleware abaixo confere a sessão do ERP (pela ponte, com a troca obrigatória de senha),
// acha a pessoa do PDV ligada à conta e aplica a regra de rota do PDV (permissoes.ts) à permissão DELA. No
// /pdv-aparelho, o middleware do aparelho (pdv.acesso.ts) faz o mesmo com a pessoa identificada. A senha do PDV de quem
// autoriza é conferida dentro do serviço.
export const pdvRouter = Router();
pdvRouter.use(copiarTrilhaAoTerminar);
pdvRouter.use(avisarAoTerminar);

/** Só a própria pessoa e o que ela pode: vale para qualquer pessoa ativa ligada à conta, mesmo sem permissão nenhuma. */
const ROTA_EU = "/eu";

pdvRouter.use(async (request: Request, response: Response, next: NextFunction) => {
  const conta = await ponte().contaDaSessao(request);
  if (!conta) {
    response.status(401).json({ message: "Sessao obrigatoria." });
    return;
  }
  if (conta.deveTrocarSenha) {
    response.status(403).json({ code: "MUST_CHANGE_PASSWORD", message: "Voce deve alterar sua senha antes de continuar. Use POST /auth/change-password." });
    return;
  }
  const quem = await pessoaDaConta(conta.id);
  if (!quem) {
    response.status(403).json({ code: "CONTA_SEM_PESSOA", message: CONTA_SEM_PESSOA });
    return;
  }
  if (!(await ativoEfetivo(quem))) {
    response.status(403).json({ code: "PESSOA_DESLIGADA", message: "Sua pessoa no PDV está desligada. Fale com o gestor." });
    return;
  }
  if (request.path !== ROTA_EU) {
    if (!(await permissoesConfiguradas())) {
      response.status(503).json({ message: SEM_PERMISSOES, code: CODIGO_SEM_PERMISSOES });
      return;
    }
    const regra = regraDaRota(`/pdv${request.path}`, request.method);
    // O aviso ao vivo não traz dado: quem só vê os relatórios também precisa dele para o painel se atualizar.
    const avisoDoPainel = () => (request.path === "/ao-vivo" ? temPermissao(quem.id, "pdv-relatorios", "view") : Promise.resolve(false));
    if (!regra || (!(await temPermissao(quem.id, regra.chave, regra.acao)) && !(await avisoDoPainel()) && !(await abriuOTurnoEPodeFechar(quem.id, `/pdv${request.path}`, request.method)))) {
      // As mesmas mensagens da guarda do ERP, que fazia esta conferência antes da A1.
      response.status(403).json({ message: regra?.acao === "view" ? "Usuario sem permissao para acessar este modulo." : "Usuario sem permissao para executar esta acao." });
      return;
    }
  }
  (request as RequisicaoDoAparelho).autorDoPdv = autorDe(quem.id, conta.id, request);
  next();
});

export async function responder(response: Response, status: number, acao: () => Promise<unknown>) {
  try {
    response.status(status).json(await acao());
  } catch (erro) {
    if (!(erro instanceof ErroDoPdv)) throw erro;
    response.status(erro.status).json({ message: erro.message });
  }
}

/** O endereço de quem chamou: cópia de `requestIp` (security/security-utils.ts), a primeira entrada do X-Forwarded-For. */
const ipDaRequisicao = (request: Request) =>
  String(request.headers["x-forwarded-for"] ?? request.ip ?? request.socket?.remoteAddress ?? "").split(",")[0].trim();

/** Pela conta do ERP: quem age é a pessoa do PDV ligada a ela; a conta só fica registrada como `usuarioSessaoId`. */
const autorDe = (pessoaId: string, contaId: string, request: Request): Autor => ({
  userId: pessoaId, ipAddress: ipDaRequisicao(request), userAgent: String(request.headers["user-agent"] ?? ""), forma: "LOGIN",
  contaLogadaId: contaId, pessoaDaContaLogadaId: pessoaId,
});

const sessaoDoCabecalho = (request: Request) => {
  const valor = request.headers["x-pdv-sessao"];
  return typeof valor === "string" && s.idValido.test(valor) ? valor : null;
};

/** O middleware do aparelho já deixa aqui quem foi identificado (com a sessão do aparelho). */
export type RequisicaoDoAparelho = Request & { autorDoPdv?: Autor };

/** Quem age: deixado pelo middleware do /pdv (login do ERP) ou pelo do aparelho. */
async function autorDaSessao(request: Request, response: Response) {
  const autor = (request as RequisicaoDoAparelho).autorDoPdv;
  if (autor) return autor;
  response.status(401).json({ message: "Sessao obrigatoria." });
  return null;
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

export function leitura(acao: (autor: Autor, request: Request) => Promise<unknown>) {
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
 * Consultas e atendimento: as mesmas no /pdv do ERP e no aparelho pareado. Turno, cadastros e fiscal no aparelho
 * só pela gestão (registrarGestao); sessões de terminal do ERP e a senha própria, só no /pdv.
 */
export function registrarAtendimento(router: Router) {
  // ── Estado, mapa, catálogo ────────────────────────────────────────────────
  router.get("/estado", leitura((autor, r) => (autor.aparelhoId
    ? estado({ aparelhoId: autor.aparelhoId }, autor.sessao?.id ?? null)
    : estado({ userId: autor.userId }, sessaoDoCabecalho(r)))));
  router.get("/mapa", leitura(() => mapa()));
  // Aviso ao vivo (Server-Sent Events): a tela de mesas e a conta releem na hora em que alguém grava algo.
  router.get("/ao-vivo", async (request, response) => {
    if (!(await autorDaSessao(request, response))) return;
    fluxoDeMudancas(request, response);
  });
  // `podeEsgotar` só escolhe o botão na tela; quem decide é o serviço.
  router.get("/catalogo", leitura(async (a) => ({ ...(await catalogo()), podeEsgotar: await podeMarcarEsgotado(a.userId) })));
  router.post("/produtos/:id/esgotado", escrita(s.esgotadoSchema, (d, a, r) => marcarEsgotado(p(r), d.esgotado, a)));
  router.get("/supervisores", leitura((autor) => listarSupervisores(autor.userId)));
  // Preferências de tela de quem está operando (a pessoa identificada no aparelho, ou a da conta do ERP).
  router.get("/preferencias", leitura((autor) => minhasPreferencias(autor.userId)));
  router.post("/preferencias", escrita(s.preferenciasSchema, (d, autor) => salvarPreferencias(autor.userId, d)));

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
  router.post("/itens/:id/cortesia", atendimento(s.cortesiaSchema, (d, a, r) => marcarCortesia(p(r), d, a)));
  // Comanda de produção que não saiu (ou 2ª via): imprime agora.
  router.post("/impressoes/:id/reimprimir", atendimento(s.vazioSchema, (_d, a, r) => reimprimir(p(r), a)));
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
  // Cupom cancelado: abre uma conta nova igual, para corrigir e fechar de novo.
  router.post("/pedidos/:id/refazer", atendimento(s.refazerContaSchema, (d, a, r) => refazerConta(p(r), d, a), 201));
  router.post("/pagamentos/:id/estornar", atendimento(s.estornarPagamentoSchema, (d, a, r) => estornarPagamento(p(r), d, a)));
}

/**
 * Caixas do turno: no ERP e no aparelho (lá, com a permissão de quem se identificou). Abrir o caixa, sangria,
 * suprimento e entregar pedem "pdv-turno" criar; conferir pede aprovar (requireMenuAccess e middleware do aparelho).
 */
/** Cupons do Caixa: no ERP, na gestão do aparelho e no Caixa de quem está identificado no aparelho. */
export function registrarCupons(router: Router) {
  // Caixa › Cupons: NFC-e do dia e reimpressão (permissão do turno do caixa).
  router.get("/turno/cupons", consulta(s.cuponsSchema, (d) => cuponsDoDia(d.dia)));
  router.get("/turno/cupons/:id/danfe", leitura((_a, r) => danfeDoCupom(p(r))));
  // Pendências que o dia escolhido não mostra (notas de outros dias, lacunas) e o reenvio da nota pendente ou recusada.
  router.get("/turno/cupons/pendencias", leitura(() => pendenciasFiscais()));
  router.post("/turno/cupons/:id/reenviar", escrita(s.vazioSchema, (_d, a, r) => reenviarCupom(p(r), a)));
  // Contas já fechadas do turno, os pagamentos de uma delas e a correção do que foi registrado errado.
  router.get("/turno/pagamentos", leitura(() => contasParaCorrigir()));
  router.get("/turno/pagamentos/:id", leitura((a, r) => pagamentosDaConta(p(r), a)));
  router.post("/turno/pagamentos/:id/corrigir", escrita(s.corrigirPagamentoSchema, (d, a, r) => corrigirPagamento(p(r), d, a)));
}

/**
 * Cancelamento da NFC-e (até 30 min), substituição e ocorrência: no ERP e no Caixa do aparelho, nunca na gestão do
 * aparelho. A regra é a mesma (pdv-fiscal aprovar) e a autorização é sempre a senha de outra pessoa.
 */
export function registrarCancelamentos(router: Router) {
  router.post("/fiscal/notas/:id/cancelar", escrita(fs.cancelarNotaSchema, (d, a, r) => cancelarNota(p(r), d, a)));
  // Original duplicada pela contingência: cancela por substituição (110112) referenciando a contingência. Só pelo Caixa, nunca pela rotina.
  router.post("/fiscal/notas/:id/cancelar-substituicao", escrita(fs.substituicaoSchema, (d, a, r) => cancelarPorSubstituicao(p(r), a, d.autorizacao)));
  router.post("/fiscal/notas/:id/ocorrencia", escrita(fs.ocorrenciaFiscalSchema, (d, a, r) => registrarOcorrencia(p(r), d, a), 201));
}

export function registrarCaixas(router: Router) {
  router.get("/turno/:id/caixas", leitura((a, r) => listarCaixas(p(r), a)));
  router.post("/turno/:id/caixas", escrita(s.abrirCaixaSchema, (d, a, r) => abrirMeuCaixa(p(r), d, a), 201));
  router.post("/turno/:id/movimentos", escrita(s.movimentoSchema, (d, a, r) => registrarMovimento(p(r), d, a), 201));
  router.post("/turno/caixas/:id/entregar", escrita(s.entregarCaixaSchema, (d, a, r) => entregarCaixa(p(r), d, a)));
  router.post("/turno/caixas/:id/conferir", escrita(s.conferirCaixaSchema, (d, a, r) => conferirCaixa(p(r), d, a)));
}

registrarAtendimento(pdvRouter);
registrarCaixas(pdvRouter);

/**
 * Gestão: turno, rastreabilidade, cadastros, pessoas e aparelhos. No /pdv pelo
 * login do ERP e na gestão do aparelho (pdv.gestao.ts), onde quem age é o gestor que digitou nome e senha.
 */
export function registrarGestao(router: Router) {
  // ── Turno e sessão ──────────────────────────────────────────────────────────
  router.post("/turno/abrir", escrita(s.abrirTurnoSchema, (d, a) => abrirTurno(d, a), 201));
  // Sem a senha do gestor: vale só se a loja deixou o atendente abrir (configuração "quem abre o turno").
  router.post("/turno/abrir-pelo-atendente", escrita(s.abrirTurnoSchema, (d, a) => abrirTurnoPeloAtendente(d, a), 201));
  router.post("/turno/:id/confirmar", escrita(s.confirmarTurnoSchema, (d, a, r) => confirmarTurno(p(r), d, a)));
  router.get("/turno/:id/resumo", leitura((a, r) => resumoDoTurno(p(r), a)));
  router.get("/turno/:id/resumo/envios", leitura((_a, r) => enviosDoTurno(p(r))));
  router.post("/turno/:id/resumo/reenviar", escrita(s.vazioSchema, (_d, a, r) => reenviarResumoDoTurno(p(r), a)));
  router.post("/turno/dia/:dia/resumo", escrita(s.vazioSchema, async (_d, a, r) => {
    const dia = s.dia.safeParse(r.params.dia);
    if (!dia.success) throw new ErroDoPdv(422, "Dia inválido.");
    return enviarResumoDoDia(dia.data, a);
  }));
  router.post("/turno/:id/encerrar", escrita(s.encerrarVendasSchema, (d, a, r) => encerrarVendas(p(r), d, a)));

  registrarCupons(router);

  // ── Relatórios (pdv-relatorios) ─────────────────────────────────────────────
  router.get("/relatorios/painel", consulta(s.filtroDoPainelSchema, (d, a) => painel(d, a)));
  router.get("/relatorios/vendas", consulta(s.filtroDoPainelSchema, (d, a) => relatorioDeVendas(d, a)));
  router.get("/relatorios/produtos", consulta(s.filtroDoPainelSchema, (d, a) => relatorioDeProdutos(d, a)));
  router.get("/relatorios/pagamentos", consulta(s.filtroDePagamentosSchema, (d, a) => relatorioDePagamentos(d, a)));
  router.get("/relatorios/pagamentos/csv", consulta(s.filtroDePagamentosSchema, (d, a) => pagamentosEmCsv(d, a)));
  router.get("/relatorios/cancelamentos", consulta(s.filtroDeCancelamentosSchema, (d, a) => relatorioDeCancelamentos(d, a)));
  router.get("/relatorios/atendentes", consulta(s.filtroDoPainelSchema, (d, a) => relatorioDeAtendentes(d, a)));
  router.get("/relatorios/acesso", consulta(s.filtroDoPainelSchema, async (_d, a) => ({ detalhar: await temPermissao(a.userId, "pdv-relatorios", "approve") })));

  // ── Rastreabilidade (pdv-turno ver) ─────────────────────────────────────────
  router.get("/turno/rastreabilidade", consulta(s.paginaTrilhaSchema, (d, a) => consultarTrilha(d, a)));
  router.get("/turno/rastreabilidade/opcoes", consulta(s.filtroTrilhaSchema, (d) => {
    if (!d.dia) throw new ErroDoPdv(422, "Escolha o dia.");
    return opcoesDaTrilha(d.dia);
  }));
  router.get("/turno/rastreabilidade/csv", async (request, response) => {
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

  // ── Cadastros ───────────────────────────────────────────────────────────────
  router.get("/cadastros", leitura(() => listarCadastros()));
  router.post("/cadastros/produtos", escrita(s.produtoSchema, (d, a) => salvarProduto(null, d, a), 201));
  router.post("/cadastros/motivos", escrita(s.motivoPadraoSchema, (d, a) => salvarMotivo(null, d, a), 201));
  router.put("/cadastros/motivos/:id", escrita(s.motivoPadraoSchema, (d, a, r) => salvarMotivo(p(r), d, a)));
  router.put("/cadastros/produtos/:id", escrita(s.produtoSchema, (d, a, r) => salvarProduto(p(r), d, a)));
  router.post("/cadastros/ambientes", escrita(s.ambienteSchema, (d, a) => salvarAmbiente(null, d, a), 201));
  router.put("/cadastros/ambientes/:id", escrita(s.ambienteSchema, (d, a, r) => salvarAmbiente(p(r), d, a)));
  router.post("/cadastros/ambientes/:id/teste", escrita(s.vazioSchema, (_d, a, r) => testarAmbiente(p(r), a)));
  router.post("/cadastros/categorias", escrita(s.categoriaSchema, (d, a) => salvarCategoria(null, d, a), 201));
  router.put("/cadastros/categorias/:id", escrita(s.categoriaSchema, (d, a, r) => salvarCategoria(p(r), d, a)));
  router.post("/cadastros/mesas", escrita(s.mesaSchema, (d, a) => salvarMesa(null, d, a), 201));
  router.post("/cadastros/mesas/lote", escrita(s.loteDeMesasSchema, (d, a) => criarMesasEmLote(d, a), 201));
  router.put("/cadastros/mesas/:id", escrita(s.mesaSchema, (d, a, r) => salvarMesa(p(r), d, a)));
  router.post("/cadastros/modificadores", escrita(s.modificadorSchema, (d, a) => salvarModificador(null, d, a), 201));
  router.put("/cadastros/modificadores/:id", escrita(s.modificadorSchema, (d, a, r) => salvarModificador(p(r), d, a)));
  router.post("/cadastros/tabelas", escrita(s.tabelaPrecoSchema, (d, a) => salvarTabela(null, d, a), 201));
  router.put("/cadastros/tabelas/:id", escrita(s.tabelaPrecoSchema, (d, a, r) => salvarTabela(p(r), d, a)));
  router.post("/cadastros/terminais", escrita(s.terminalSchema, (d, a) => salvarTerminal(null, d, a), 201));
  router.put("/cadastros/terminais/:id", escrita(s.terminalSchema, (d, a, r) => salvarTerminal(p(r), d, a)));
  router.post("/cadastros/pontos-caixa", escrita(s.pontoCaixaSchema, (d, a) => salvarPontoCaixa(null, d, a), 201));
  router.put("/cadastros/pontos-caixa/:id", escrita(s.pontoCaixaSchema, (d, a, r) => salvarPontoCaixa(p(r), d, a)));
  router.get("/cadastros/resumo", leitura((a) => configuracaoDoResumo(a)));
  router.post("/cadastros/resumo/destinatarios", escrita(s.destinatarioSchema, (d, a) => salvarDestinatario(null, d, a), 201));
  router.put("/cadastros/resumo/destinatarios/:id", escrita(s.destinatarioSchema, (d, a, r) => salvarDestinatario(p(r), d, a)));
  router.post("/cadastros/resumo/destinatarios/:id/teste", escrita(s.vazioSchema, (_d, a, r) => enviarTeste(p(r), a)));
  router.put("/cadastros/resumo/limite", escrita(s.limiteAlertaSchema, (d, a) => salvarLimiteDeAlerta(d.limiteAlertaDiferenca, a)));
  router.put("/cadastros/configuracao", escrita(s.configuracaoSchema, (d, a) => salvarConfiguracao(d, a)));

  // ── Pessoas e aparelhos (o serviço exige "pdv-cadastros" administrar) ─────────
  router.get("/cadastros/pessoas", leitura((autor) => listarPessoas(autor)));
  router.get("/cadastros/pessoas/contas-do-erp", leitura((autor) => contasParaVincular(autor)));
  router.get("/cadastros/papeis", leitura((autor) => papeis(autor)));
  router.post("/cadastros/pessoas", escrita(s.novaPessoaSchema, (d, a) => criarPessoa(d, a), 201));
  router.put("/cadastros/pessoas/:id", escrita(s.alterarPessoaSchema, (d, a, r) => alterarPessoa(p(r), d, a)));
  router.post("/cadastros/pessoas/:id/desligar", escrita(s.desligarPessoaSchema, (d, a, r) => desligarOuReligar(p(r), "desligar", d, a)));
  router.post("/cadastros/pessoas/:id/religar", escrita(s.desligarPessoaSchema, (d, a, r) => desligarOuReligar(p(r), "religar", d, a)));
  router.post("/cadastros/pessoas/:id/senha", escrita(s.gerirSenhaSchema, (d, a, r) => gerirSenha(p(r), d.acao, d.motivo, a)));
  // O código aparece só nesta resposta; a pessoa o usa na própria entrada da grade do aparelho (A1 §8.4).
  router.post("/cadastros/pessoas/:id/codigo-senha", escrita(s.vazioSchema, (_d, a, r) => gerarCodigoDeSenha(p(r), a), 201));
  router.get("/cadastros/aparelhos", leitura((autor) => listarAparelhos(autor)));
  router.post("/cadastros/terminais/:id/pareamento", escrita(s.vazioSchema, (_d, a, r) => gerarPareamento(p(r), a), 201));
  router.post("/cadastros/aparelhos/:id/revogar", escrita(s.revogarAparelhoSchema, (d, a, r) => revogarAparelho(p(r), d.motivo, a)));

  // ── Fiscal (pdv-fiscal): ver lê; o cadastro fiscal do produto é editar; o resto é administrar ──
  // Nada aqui emite nota (a emissão é no fechamento da conta; aqui só se liga ou desliga). Certificado, senha e CSC
  // entram cifrados e nunca voltam na resposta. Sem ERP, o emitente fica sem empresa do cadastro (A1 (g)).
  router.get("/fiscal/cadastros", leitura(() => cadastrosFiscais()));
  router.put("/fiscal/emitente", escrita(fs.emitenteSchema, (d, a) => salvarEmitente(d, a)));
  router.post("/fiscal/certificado", escrita(fs.certificadoSchema, (d, a) => enviarCertificado(d, a), 201));
  router.put("/fiscal/csc", escrita(fs.cscSchema, (d, a) => salvarCsc(d, a)));
  router.get("/fiscal/produtos", consulta(fs.filtroProdutosFiscaisSchema, (d) => produtosFiscais(d)));
  router.put("/fiscal/produtos/:id", escrita(fs.camposFiscaisSchema, (d, a, r) => salvarFiscalDoProduto(p(r), d, a)));
  router.post("/fiscal/produtos/aplicar", escrita(fs.aplicarFiscalSchema, (d, a) => aplicarFiscalEmLote(d, a)));
  router.post("/fiscal/tributos", escrita(fs.tributosSchema, (d, a) => importarTributos(d, a)));
  router.put("/fiscal/emissao", escrita(fs.emissaoSchema, (d, a) => ligarEmissao(d.emitirNfce, a)));
  router.post("/fiscal/credenciadoras", escrita(fs.credenciadoraSchema, (d, a) => salvarCredenciadora(null, d, a), 201));
  router.put("/fiscal/credenciadoras/:id", escrita(fs.credenciadoraSchema, (d, a, r) => salvarCredenciadora(p(r), d, a)));
  router.post("/fiscal/maquininhas", escrita(fs.maquininhaSchema, (d, a) => salvarMaquininha(null, d, a), 201));
  router.put("/fiscal/maquininhas/:id", escrita(fs.maquininhaSchema, (d, a, r) => salvarMaquininha(p(r), d, a)));
}

registrarGestao(pdvRouter);

// ── Sessões de terminal do ERP (o aparelho tem a própria sessão) ─────────────
pdvRouter.get("/sessoes", leitura((autor) => sessoesAbertas(autor.userId)));
pdvRouter.post("/sessoes", escrita(s.abrirSessaoSchema, (d, a) => abrirSessao(d.terminalId, a), 201));
pdvRouter.post("/sessoes/:id/encerrar", escrita(s.encerrarSessaoSchema, (d, a, r) => encerrarSessao(p(r), d.motivo, a)));

// ── A própria pessoa: quem é, o papel e o que pode no PDV (os botões das telas usam isto) ──
pdvRouter.get(ROTA_EU, leitura((autor) => eu(autor.userId, autor.contaLogadaId ?? null)));

// ── Senha do PDV (a própria) ────────────────────────────────────────────────
pdvRouter.get("/senha", leitura((autor) => minhaSenha(autor.userId)));
pdvRouter.post("/senha", escrita(s.senhaSchema, (d, a) => definirSenha(d.senha, a)));

// ── Fiscal que fica só no /pdv (login do ERP): XML e zip com CPF inteiro, cancelamento e ocorrência ──
// Os cadastros fiscais estão em registrarGestao (valem também na gestão do aparelho).
// XML autorizado para o contador (pdv-fiscal aprovar, §8.3 do plano): só pelo login do ERP, e cada download fica na trilha.
pdvRouter.get("/fiscal/notas/:id/xml", async (request, response) => {
  const autor = await autorDaSessao(request, response);
  if (!autor) return;
  try {
    const { nome, xml } = await xmlDoCupom(p(request), autor);
    response.setHeader("Content-Type", "application/xml; charset=utf-8");
    // O XML traz o CPF/CNPJ inteiro: nada de cópia em cache do navegador ou de proxy.
    response.setHeader("Cache-Control", "no-store");
    response.setHeader("Content-Disposition", `attachment; filename="${nome}"`);
    response.status(200).send(xml);
  } catch (erro) {
    if (!(erro instanceof ErroDoPdv)) throw erro;
    response.status(erro.status).json({ message: erro.message });
  }
});
// Zip do mês para o contador (XML autorizados + planilhas de notas e lacunas): também pdv-fiscal aprovar, com trilha.
pdvRouter.get("/fiscal/exportacao", async (request, response) => {
  const autor = await autorDaSessao(request, response);
  if (!autor) return;
  const dados = parseBody(fs.exportacaoSchema, request.query ?? {}, response);
  if (!dados) return;
  const { nome, zip } = await exportarMes(dados.mes, autor);
  response.setHeader("Content-Type", "application/zip");
  response.setHeader("Cache-Control", "no-store");
  response.setHeader("Content-Disposition", `attachment; filename="${nome}"`);
  response.status(200).send(zip);
});
registrarCancelamentos(pdvRouter);
