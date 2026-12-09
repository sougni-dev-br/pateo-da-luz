// Cancelamento da NFC-e (D-F2-6 e plano §7.4). Dentro dos 30 minutos, numa operação só:
//   1. fora de transação: evento 110111 montado, assinado, validado e enviado à SEFAZ;
//   2. registrado pela SEFAZ, uma transação: nota CANCELADA (com o procEventoNFe), conta CANCELADA, pagamentos estornados
//      (só os de caixa ainda aberto; os de caixa entregue viram ocorrência para quem confere) e trilha.
// Recusado pela SEFAZ ou sem resposta, nada muda no PDV. Depois dos 30 minutos o PDV não cancela: registra a ocorrência
// para o contador.
// Conta dividida (uma nota por parte): cancela só a nota daquela parte, que volta a aberta com os pagamentos como estão
// (nenhum dinheiro se move sozinho); a conta fechada reabre e a parte emite outra nota ao fechar de novo. Só com o turno
// da conta aberto (docs/PDV_CANCELAMENTO_PARTE_PLANO.md).
// Se a SEFAZ registrou e o PDV não gravou (queda entre os passos 1 e 2), a nota fica com o evento registrado e o
// cancelamento se conclui pela consulta: na próxima ação sobre a nota, mesmo depois do prazo, e na rotina em segundo plano.
import { randomUUID } from "node:crypto";

import type { NotaFiscal } from "@prisma/client";

import { prisma } from "../../../config/database.js";
import { ajusteJaFeito, registrarAjuste } from "../../pdv/auditoria.service.js";
import type { Tx } from "../../pdv/pedido.base.js";
import { conflito, ErroDoPdv, naoEncontrado, type Autor } from "../../pdv/pdv.erros.js";
import { numeroLivreNoBalcao } from "../../pdv/comanda.service.js";
import { validarSupervisor, type Autorizacao } from "../../pdv/supervisao.service.js";
import { copiarTrilhaParaErp, registrarNaTrilha } from "../../pdv/trilha.service.js";
import { gerarEventoCancelamento, JustificativaInvalida, justificativaFiscal } from "../nfce/evento.js";
import { XmlForaDoSchema } from "../nfce/nota.js";
import { campoDaResposta, cancelamentoNaConsulta, consultarNfce, enviarEvento, FalhaDeComunicacao, montarProcEvento } from "../sefaz.js";
import { transporteDoAmbiente } from "../sefaz-simulada.js";
import { comprimir, credenciais, emitenteParaEmitir, eventoDaNota, umaPorConta } from "./emissao.service.js";

export type PedidoDeCancelamento = { clientId: string; justificativa: string; autorizacao: Autorizacao };
export type CancelamentoFeito = {
  situacao: "CANCELADA"; estornados: number; caixaEntregue: boolean;
  /** Só na conta dividida: a pessoa cuja parte reabriu, ou null se o turno já tinha encerrado e ela não reabriu. */
  parteReaberta?: number | null;
};

/** O cancelamento que a SEFAZ registrou: o arquivo para o contador, o protocolo e a hora. */
type Registro = { procEvento: string; protocolo: string; registradoEm: Date; daConsulta?: boolean };
type DadosDaGravacao = { clientId: string; justificativa: string; supervisorId: string | null; reconciliado: boolean };

/** Respostas do evento que dizem que a SEFAZ tem o cancelamento (135/155 registrado, 573 duplicidade). */
const SEFAZ_TEM_O_CANCELAMENTO = [135, 155, 573];
/** 501: a SEFAZ recusou por prazo (o relógio dela venceu antes do nosso): a ocorrência passa a valer. */
const RECUSADO_POR_PRAZO = 501;

const naoCancelavel = (nota: Pick<NotaFiscal, "estado">) =>
  nota.estado === "CANCELADA" ? "Esta nota já está cancelada." : "Só a nota autorizada pode ser cancelada.";

function conferirPrazo(nota: NotaFiscal, agora: Date) {
  if (!nota.prazoCancelamentoAte || nota.prazoCancelamentoAte.getTime() <= agora.getTime()) {
    throw conflito("Passaram os 30 minutos para cancelar esta nota. O PDV não cancela mais: registre a ocorrência para o contador.");
  }
}

const turnoDaContaAberto = async (pedidoId: string) =>
  (await prisma.pdvPedido.findUniqueOrThrow({ where: { id: pedidoId }, select: { turno: { select: { status: true } } } })).turno.status === "ABERTO";

/**
 * A parte só reabre com o turno aberto. E, na contingência, a tentativa anterior se resolve antes (da conta ou da
 * parte): cancelada esta nota, a rotina deixaria de consultá-la e uma NFC-e autorizada ficaria perdida na SEFAZ.
 */
async function conferirDependencias(nota: NotaFiscal) {
  if (nota.parteId && !(await turnoDaContaAberto(nota.pedidoId))) {
    throw conflito("O turno desta conta já foi encerrado: a parte não pode reabrir. Registre a ocorrência para o contador.");
  }
  if (!nota.substituiNotaId) return;
  const original = await prisma.notaFiscal.findUniqueOrThrow({ where: { id: nota.substituiNotaId }, select: { estado: true, protocolo: true } });
  if (original.estado !== "SUBSTITUIDA") return;
  throw conflito(original.protocolo
    ? "A tentativa anterior desta venda também foi autorizada: cancele-a por substituição antes de cancelar este cupom."
    : "A tentativa anterior desta venda ainda não foi conferida na SEFAZ. Aguarde alguns minutos e tente de novo.");
}

/** A nota (da conta ou de uma parte) autorizada e dentro do prazo. */
function conferirCancelavel(nota: NotaFiscal, agora: Date) {
  if (nota.estado !== "AUTORIZADA") throw conflito(naoCancelavel(nota));
  if (!nota.protocolo) throw conflito("A nota autorizada está sem o protocolo da SEFAZ. Fale com o suporte.");
  conferirPrazo(nota, agora);
}

async function buscarNota(notaId: string): Promise<NotaFiscal> {
  const nota = await prisma.notaFiscal.findUnique({ where: { id: notaId } });
  if (!nota) throw naoEncontrado("Nota");
  return nota;
}

const temEventoComCodigo = async (notaId: string, codigos: number[]) =>
  (await prisma.notaFiscalEvento.count({ where: { notaId, tipo: "CANCELAMENTO", cStat: { in: codigos } } })) > 0;

/** A SEFAZ já respondeu que registrou (ou que já tinha) o cancelamento, e a nota segue autorizada no PDV. */
const cancelamentoSemGravar = (nota: NotaFiscal) =>
  nota.estado === "AUTORIZADA" && !nota.canceladaEm ? temEventoComCodigo(nota.id, SEFAZ_TEM_O_CANCELAMENTO) : Promise.resolve(false);

async function conexao() {
  const emitente = await emitenteParaEmitir(prisma);
  const { credencial } = await credenciais(prisma, emitente, false);
  return { emitente, credencial };
}

/** O cancelamento que a consulta pela chave mostra; null se a SEFAZ não o tem. Sem resposta: 503, nada muda. */
async function cancelamentoNaSefaz(nota: NotaFiscal, autor: Autor): Promise<Registro | null> {
  const { credencial } = await conexao();
  try {
    const consulta = await consultarNfce(nota.chave, nota.ambiente, credencial, transporteDoAmbiente(nota.ambiente));
    await eventoDaNota(prisma, nota.id, "CONSULTA", { cStat: consulta.cStat, xMotivo: consulta.xMotivo, xml: consulta.resposta, autorId: autor.userId });
    const registro = cancelamentoNaConsulta(consulta.resposta);
    return registro && { ...registro, daConsulta: true };
  } catch (erro) {
    if (!(erro instanceof FalhaDeComunicacao)) throw erro;
    await eventoDaNota(prisma, nota.id, "ERRO_COMUNICACAO", { xMotivo: `consulta do cancelamento: ${erro.message}`, autorId: autor.userId });
    throw new ErroDoPdv(503, "A SEFAZ não respondeu à consulta do cancelamento. Nada mudou no PDV: tente de novo em instantes.");
  }
}

/** Envia o evento; duplicidade (uma tentativa anterior passou) se resolve pela consulta. Sem registro: erro, nada muda. */
async function registrarNaSefaz(nota: NotaFiscal, justificativa: string, autor: Autor): Promise<Registro> {
  const { emitente, credencial } = await conexao();
  let gerado;
  try {
    gerado = await gerarEventoCancelamento(
      { chave: nota.chave, cnpjEmitente: emitente.cnpj, ambiente: nota.ambiente, protocolo: nota.protocolo!, justificativa, quando: new Date() },
      nota.numero, credencial,
    );
  } catch (erro) {
    if (erro instanceof JustificativaInvalida) throw new ErroDoPdv(400, erro.message);
    if (erro instanceof XmlForaDoSchema) throw conflito(`O cancelamento não passou na validação oficial: ${erro.erros.slice(0, 3).join(" | ")}`);
    throw erro;
  }
  let r;
  try {
    r = await enviarEvento(gerado.envio, nota.ambiente, credencial, transporteDoAmbiente(nota.ambiente));
  } catch (erro) {
    if (!(erro instanceof FalhaDeComunicacao)) throw erro;
    await eventoDaNota(prisma, nota.id, "ERRO_COMUNICACAO", { xMotivo: `cancelamento: ${erro.message}`, autorId: autor.userId });
    throw new ErroDoPdv(503, "A SEFAZ não respondeu ao cancelamento. Nada mudou no PDV: tente de novo em instantes.");
  }
  await eventoDaNota(prisma, nota.id, "CANCELAMENTO", { cStat: r.cStat, xMotivo: r.xMotivo, xml: r.resposta, autorId: autor.userId, protocolo: "protocolo" in r ? r.protocolo : undefined });
  if (r.situacao === "REGISTRADO") return { procEvento: montarProcEvento(gerado.evento, r.retEvento), protocolo: r.protocolo, registradoEm: r.registradoEm };
  if (r.situacao === "RECUSADO") throw conflito(`A SEFAZ recusou o cancelamento (${r.cStat}: ${r.xMotivo}). Nada mudou no PDV.`);
  const ja = await cancelamentoNaSefaz(nota, autor);
  if (ja) return ja;
  throw new ErroDoPdv(503, "A SEFAZ diz que o cancelamento já foi pedido, mas a consulta não confirmou. Tente de novo em instantes.");
}

/** Estorna os pagamentos de caixa aberto; os de caixa já entregue ficam como estão (quem confere ajusta). */
async function estornarPagamentos(tx: Tx, pedidoId: string) {
  const pagamentos = await tx.pdvPagamento.findMany({ where: { pedidoId, status: "APROVADO" }, select: { id: true, caixaId: true, forma: true, valor: true } });
  const estornados: typeof pagamentos = [];
  const deCaixaEntregue: typeof pagamentos = [];
  for (const p of pagamentos) {
    // Mesmo cuidado do estorno comum: a entrega do caixa espera esta transação.
    const linhas = await tx.$queryRaw<Array<{ status: string }>>`SELECT "status"::text FROM "PdvCaixa" WHERE "id" = ${p.caixaId} FOR SHARE`;
    if (linhas[0]?.status === "ABERTO") {
      await tx.pdvPagamento.update({ where: { id: p.id }, data: { status: "CANCELADO", trocoValor: 0 } });
      estornados.push(p);
    } else {
      deCaixaEntregue.push(p);
    }
  }
  return { estornados, deCaixaEntregue };
}

const resumoDoPagamento = (p: { id: string; forma: string; valor: { toFixed: (n: number) => string }; caixaId: string }) =>
  ({ pagamentoId: p.id, forma: p.forma, valor: p.valor.toFixed(2), caixaId: p.caixaId });

/**
 * Conta dividida: a parte da nota cancelada volta a aberta e, se a conta já tinha fechado, ela volta a dividida e
 * reaparece na mesa. Os pagamentos ficam. Com o turno já encerrado (fechou entre a SEFAZ e a gravação) não se reabre:
 * a venda fica sem cupom e vira ocorrência para a conferência.
 */
async function reabrirParte(tx: Tx, nota: NotaFiscal & { parteId: string }, turnoAberto: boolean, supervisorId: string | null, autor: Autor) {
  const parte = await tx.pdvParte.findUniqueOrThrow({ where: { id: nota.parteId }, select: { ordem: true, status: true, total: true } });
  if (!turnoAberto) {
    await tx.fiscalOcorrencia.create({
      data: {
        notaId: nota.id, tipo: "CANCELAMENTO_COM_CAIXA_ENTREGUE", supervisorId, registradaPorId: autor.userId,
        motivo: "Nota cancelada com o turno já encerrado: a conta não reabriu e a parte ficou sem cupom. Ver com o contador.",
        detalhe: { parte: parte.ordem },
      },
    });
    return { parte, reaberta: false };
  }
  await tx.pdvParte.update({ where: { id: nota.parteId }, data: { status: "ABERTA", concluidaEm: null, trocoValor: 0 } });
  const pedido = await tx.pdvPedido.findUniqueOrThrow({
    where: { id: nota.pedidoId }, select: { status: true, comandaId: true, comanda: { select: { mesaId: true, numero: true } } },
  });
  if (pedido.status === "FECHADO") {
    const outrasNotas = await tx.notaFiscal.count({ where: { pedidoId: nota.pedidoId, estado: "AUTORIZADA" } });
    await tx.pdvPedido.update({
      where: { id: nota.pedidoId },
      data: { status: "DIVIDIDA", fechadoEm: null, fechadoPorId: null, trocoValor: 0, ...(outrasNotas === 0 ? { documentoTipo: "NAO_FISCAL" as const } : {}) },
    });
    // O número de balcão é reaproveitado depois que a conta fecha: se outra comanda o usa agora, esta leva um novo.
    const numero = pedido.comanda.mesaId ? undefined : await numeroLivreNoBalcao(tx, pedido.comanda.numero);
    await tx.pdvComanda.update({ where: { id: pedido.comandaId }, data: { status: "ABERTA", numero } });
  }
  return { parte, reaberta: true };
}

/** Grava o cancelamento que a SEFAZ registrou: nota, conta (ou parte), estornos, ocorrência do caixa entregue e trilha. */
async function gravarCancelamento(nota: NotaFiscal, registro: Registro, dados: DadosDaGravacao, autor: Autor): Promise<CancelamentoFeito> {
  return prisma.$transaction(async (tx) => {
    // Turno antes do pedido, como no atendimento: o encerramento das vendas espera esta transação.
    const turnos = await tx.$queryRaw<Array<{ status: string }>>`SELECT "status"::text FROM "TurnoCaixa" WHERE "id" = (SELECT "turnoId" FROM "PdvPedido" WHERE "id" = ${nota.pedidoId}) FOR SHARE`;
    await tx.$queryRaw`SELECT "id" FROM "PdvPedido" WHERE "id" = ${nota.pedidoId} FOR UPDATE`;
    await tx.$queryRaw`SELECT "id" FROM "NotaFiscal" WHERE "id" = ${nota.id} FOR UPDATE`;
    const atual = await tx.notaFiscal.findUniqueOrThrow({ where: { id: nota.id }, select: { estado: true } });
    if (atual.estado !== "AUTORIZADA") throw conflito(naoCancelavel(atual));
    await tx.notaFiscal.update({
      where: { id: nota.id },
      data: {
        estado: "CANCELADA", xJust: dados.justificativa, canceladaEm: registro.registradoEm, protocoloCancelamento: registro.protocolo,
        xmlCancelamentoGz: comprimir(registro.procEvento), canceladaPorId: autor.userId, cancelamentoSupervisorId: dados.supervisorId,
      },
    });
    const pedido = await tx.pdvPedido.findUniqueOrThrow({ where: { id: nota.pedidoId }, select: { turnoId: true, total: true, status: true } });
    if (nota.parteId) {
      const { parte, reaberta } = await reabrirParte(tx, { ...nota, parteId: nota.parteId }, turnos[0]?.status === "ABERTO", dados.supervisorId, autor);
      await registrarAjuste(tx, {
        clientId: dados.clientId, tipo: "CANCELAMENTO_NOTA", pedidoId: nota.pedidoId, turnoId: pedido.turnoId, motivo: dados.justificativa,
        // O dinheiro não muda: a parte continua valendo o mesmo.
        supervisorId: dados.supervisorId, valorAntes: parte.total, valorDepois: parte.total,
        detalhe: {
          notaId: nota.id, serie: nota.serie, numero: nota.numero, chave: nota.chave, protocoloCancelamento: registro.protocolo,
          parte: parte.ordem, parteReaberta: reaberta, contaAntes: pedido.status, reconciliado: dados.reconciliado,
        },
      }, autor);
      return { situacao: "CANCELADA" as const, estornados: 0, caixaEntregue: false, parteReaberta: reaberta ? parte.ordem : null };
    }
    const { estornados, deCaixaEntregue } = await estornarPagamentos(tx, nota.pedidoId);
    await tx.pdvPedido.update({ where: { id: nota.pedidoId }, data: { status: "CANCELADO" } });
    const detalhe = {
      notaId: nota.id, serie: nota.serie, numero: nota.numero, chave: nota.chave, protocoloCancelamento: registro.protocolo,
      contaAntes: pedido.status, estornados: estornados.map(resumoDoPagamento), naoEstornados: deCaixaEntregue.map(resumoDoPagamento),
      // Concluído pela consulta: a SEFAZ registrou numa tentativa anterior que o PDV não chegou a gravar.
      reconciliado: dados.reconciliado,
    };
    if (deCaixaEntregue.length > 0) {
      await tx.fiscalOcorrencia.create({
        data: {
          notaId: nota.id, tipo: "CANCELAMENTO_COM_CAIXA_ENTREGUE", supervisorId: dados.supervisorId, registradaPorId: autor.userId,
          motivo: "Nota cancelada com o caixa do pagamento já entregue: o estorno não foi feito. Ajustar na conferência do caixa.",
          detalhe: { pagamentos: deCaixaEntregue.map(resumoDoPagamento) },
        },
      });
    }
    await registrarAjuste(tx, {
      clientId: dados.clientId, tipo: "CANCELAMENTO_NOTA", pedidoId: nota.pedidoId, turnoId: pedido.turnoId, motivo: dados.justificativa,
      supervisorId: dados.supervisorId, valorAntes: pedido.total, valorDepois: 0, detalhe,
    }, autor);
    return { situacao: "CANCELADA" as const, estornados: estornados.length, caixaEntregue: deCaixaEntregue.length > 0 };
  });
}

/** Na requisição: falha depois do registro na SEFAZ vira 503 com o caminho (tentar de novo conclui pela consulta). */
async function gravarNaRequisicao(nota: NotaFiscal, registro: Registro, dados: DadosDaGravacao, autor: Autor) {
  try {
    return await gravarCancelamento(nota, registro, dados, autor);
  } catch (erro) {
    if (erro instanceof ErroDoPdv) throw erro;
    console.error(`[nfce] cancelamento da nota ${nota.id} registrado na SEFAZ e não gravado:`, erro instanceof Error ? erro.message : erro);
    throw new ErroDoPdv(503, "A SEFAZ cancelou a nota, mas o PDV não terminou de gravar. Tente de novo: o PDV confere na SEFAZ e conclui o cancelamento.");
  }
}

const ENTIDADES: Record<string, string> = { "&amp;": "&", "&lt;": "<", "&gt;": ">", "&quot;": "\"", "&#39;": "'", "&apos;": "'" };
/** Texto de um campo do XML como a pessoa escreveu (o XML guarda &, <, >, aspas e apóstrofo escapados). */
export const desescapar = (texto: string) => texto.replace(/&(?:amp|lt|gt|quot|apos|#39);/g, (e) => ENTIDADES[e]);

/**
 * A justificativa a gravar. Veio da consulta (tentativa anterior que o PDV não gravou): a que a SEFAZ registrou.
 * Veio do nosso envio: a deste pedido, já como a pessoa escreveu (sem reler o XML).
 */
const justificativaDoRegistro = (registro: Registro, alternativa: string) => {
  if (!registro.daConsulta) return alternativa;
  const xJust = campoDaResposta(registro.procEvento, "xJust");
  return xJust ? desescapar(xJust) : alternativa;
};

/** Conclui o cancelamento que a SEFAZ tem e o PDV não gravou. Devolve null se a SEFAZ não o tem (o pedido segue normal). */
async function concluirPendente(nota: NotaFiscal, dados: Omit<DadosDaGravacao, "reconciliado">, autor: Autor): Promise<CancelamentoFeito | null> {
  if (!(await cancelamentoSemGravar(nota))) return null;
  const registro = await cancelamentoNaSefaz(nota, autor);
  if (!registro) return null;
  return gravarNaRequisicao(nota, registro, { ...dados, justificativa: justificativaDoRegistro(registro, dados.justificativa), reconciliado: true }, autor);
}

/** O mesmo clientId devolve o que já foi feito, se foi este cancelamento; de outra ação, é erro de quem chamou. */
async function cancelamentoJaFeito(clientId: string, notaId: string): Promise<CancelamentoFeito | null> {
  const feito = await ajusteJaFeito(prisma, clientId);
  if (!feito) return null;
  const d = (feito.detalhe ?? {}) as { notaId?: string; estornados?: unknown[]; naoEstornados?: unknown[]; parte?: number; parteReaberta?: boolean };
  if (feito.tipo !== "CANCELAMENTO_NOTA" || d.notaId !== notaId) throw conflito("Este pedido (clientId) já foi usado em outra ação. Recarregue a tela.");
  return {
    situacao: "CANCELADA", estornados: d.estornados?.length ?? 0, caixaEntregue: (d.naoEstornados?.length ?? 0) > 0,
    ...(d.parte !== undefined ? { parteReaberta: d.parteReaberta ? d.parte : null } : {}),
  };
}

/** Cancela a NFC-e da conta em até 30 minutos, com supervisor. Repetir o mesmo clientId devolve o que já foi feito. */
export async function cancelarNota(notaId: string, dados: PedidoDeCancelamento, autor: Autor, agora = new Date()): Promise<CancelamentoFeito> {
  const feito = await cancelamentoJaFeito(dados.clientId, notaId);
  if (feito) return feito;
  let justificativa: string;
  try {
    justificativa = justificativaFiscal(dados.justificativa);
  } catch (erro) {
    if (erro instanceof JustificativaInvalida) throw new ErroDoPdv(400, erro.message);
    throw erro;
  }
  const inicial = await buscarNota(notaId);
  if (inicial.estado !== "AUTORIZADA") throw conflito(naoCancelavel(inicial));
  // O prazo não barra quem só vai concluir o que a SEFAZ já registrou.
  if (!(await cancelamentoSemGravar(inicial))) {
    conferirCancelavel(inicial, agora);
    await conferirDependencias(inicial);
  }
  const supervisorId = await validarSupervisor(dados.autorizacao, autor, agora);
  // Uma ação fiscal por conta (ou parte) de cada vez: a mesma fila da emissão e do reenvio.
  return umaPorConta(inicial.parteId ?? inicial.pedidoId, async () => {
    const repetido = await cancelamentoJaFeito(dados.clientId, notaId);
    if (repetido) return repetido;
    const nota = await buscarNota(notaId);
    if (nota.estado !== "AUTORIZADA") throw conflito(naoCancelavel(nota));
    const concluido = await concluirPendente(nota, { clientId: dados.clientId, justificativa, supervisorId }, autor);
    if (concluido) return concluido;
    conferirCancelavel(nota, new Date());
    await conferirDependencias(nota);
    const registro = await registrarNaSefaz(nota, justificativa, autor);
    // Pela duplicidade (573), vale a justificativa que a SEFAZ registrou na tentativa anterior.
    return gravarNaRequisicao(nota, registro, {
      clientId: dados.clientId, justificativa: justificativaDoRegistro(registro, justificativa), supervisorId, reconciliado: Boolean(registro.daConsulta),
    }, autor);
  });
}

// ── Fora do prazo: ocorrência para o contador ───────────────────────────────
export type PedidoDeOcorrencia = { clientId: string; motivo: string; autorizacao: Autorizacao };

async function dentroDoPrazo(nota: NotaFiscal, agora: Date) {
  if (!nota.prazoCancelamentoAte || nota.prazoCancelamentoAte.getTime() <= agora.getTime()) return false;
  if (nota.parteId && !(await turnoDaContaAberto(nota.pedidoId))) return false;
  return !(await temEventoComCodigo(nota.id, [RECUSADO_POR_PRAZO]));
}

/**
 * Pedido de cancelamento depois dos 30 minutos (D-F2-6): o PDV não cancela; registra com motivo e supervisor.
 * Na mesma fila da conta: não se registra "não cancelada" enquanto um cancelamento está em andamento.
 */
export async function registrarOcorrencia(notaId: string, dados: PedidoDeOcorrencia, autor: Autor, agora = new Date()) {
  const repetida = await prisma.fiscalOcorrencia.findUnique({ where: { clientId: dados.clientId } });
  if (repetida) {
    if (repetida.notaId !== notaId) throw conflito("Este pedido (clientId) já foi usado em outra nota. Recarregue a tela.");
    return { id: repetida.id, tipo: repetida.tipo };
  }
  const inicial = await buscarNota(notaId);
  if (inicial.estado !== "AUTORIZADA") throw conflito(naoCancelavel(inicial));
  if (await dentroDoPrazo(inicial, agora)) throw conflito("A nota ainda está no prazo de 30 minutos: cancele a nota em vez de registrar a ocorrência.");
  const supervisorId = await validarSupervisor(dados.autorizacao, autor, agora);
  return umaPorConta(inicial.parteId ?? inicial.pedidoId, async () => {
    const nota = await buscarNota(notaId);
    if (nota.estado !== "AUTORIZADA") throw conflito(naoCancelavel(nota));
    // A SEFAZ respondeu que tem o cancelamento (tentativa anterior que o PDV não gravou): não há "não cancelada" a registrar.
    if (await cancelamentoSemGravar(nota)) {
      const concluido = await concluirPendente(nota, { clientId: dados.clientId, justificativa: dados.motivo, supervisorId }, autor);
      if (concluido) throw conflito("A SEFAZ já tinha cancelado esta nota: o PDV concluiu o cancelamento agora (conta cancelada e pagamentos estornados). Recarregue a tela.");
      const comContador = await prisma.fiscalOcorrencia.count({ where: { notaId, tipo: "CANCELAMENTO_NAO_CONFIRMADO" } });
      throw conflito(comContador > 0
        ? "Esta nota já está nas ocorrências do contador: a SEFAZ respondeu que registrou o cancelamento e a consulta nunca confirmou. Ele confere no portal da SEFAZ."
        : "A SEFAZ respondeu que registrou o cancelamento desta nota, mas a consulta ainda não o mostra. O PDV continua conferindo sozinho; tente mais tarde ou fale com o contador.");
    }
    return prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT "id" FROM "NotaFiscal" WHERE "id" = ${notaId} FOR UPDATE`;
      const atual = await tx.notaFiscal.findUniqueOrThrow({ where: { id: notaId }, select: { estado: true } });
      if (atual.estado !== "AUTORIZADA") throw conflito(naoCancelavel(atual));
      const ocorrencia = await tx.fiscalOcorrencia.create({
        data: {
          clientId: dados.clientId, notaId, tipo: "CANCELAMENTO_FORA_DO_PRAZO", motivo: dados.motivo, supervisorId, registradaPorId: autor.userId,
          detalhe: { serie: nota.serie, numero: nota.numero, chave: nota.chave, autorizadaEm: nota.autorizadaEm?.toISOString() ?? null, contaDividida: Boolean(nota.parteId) },
        },
      });
      await registrarNaTrilha(tx, autor, {
        acao: "PDV_OCORRENCIA_FISCAL", entidade: "FiscalOcorrencia", entidadeId: ocorrencia.id,
        depois: { tipo: ocorrencia.tipo, notaId, serie: nota.serie, numero: nota.numero, motivo: dados.motivo, supervisorId },
      });
      return { id: ocorrencia.id, tipo: ocorrencia.tipo };
    });
  });
}

// ── Segundo plano: cancelamentos que a SEFAZ registrou e o PDV não gravou ───
/** Consultas pela mesma chave se espaçam (1, 2, 4… min, até 6 h): consulta repetida é punida pela SEFAZ (656). */
const ESPERA_INICIAL_MS = 60_000;
const ESPERA_MAXIMA_MS = 6 * 60 * 60_000;
/** Depois disso a rotina para de consultar a nota e avisa no log: fica para o suporte e o contador. */
export const TENTATIVAS_DA_RECONCILIACAO = 12;
export const esperaDaReconciliacao = (consultas: number) => Math.min(ESPERA_INICIAL_MS * 2 ** Math.max(consultas - 1, 0), ESPERA_MAXIMA_MS);

type EventoResumido = { tipo: string; cStat: number | null; em: Date };
/** Consultas feitas depois do último "SEFAZ tem o cancelamento" e a hora da mais recente. */
function consultasDepoisDoRegistro(eventos: EventoResumido[]) {
  let consultas = 0;
  let ultima: Date | null = null;
  for (const e of eventos) {
    if (e.tipo === "CANCELAMENTO" && e.cStat !== null && SEFAZ_TEM_O_CANCELAMENTO.includes(e.cStat)) { consultas = 0; ultima = null; }
    else if (e.tipo === "CONSULTA") { consultas += 1; ultima = e.em; }
  }
  return { consultas, ultima };
}

/** A nota está na vez: nunca consultada, ou já passou a espera; parada depois do limite de tentativas. */
export function naVezDaReconciliacao(eventos: EventoResumido[], agora: number): "AGORA" | "ESPERAR" | "DESISTIU" {
  const { consultas, ultima } = consultasDepoisDoRegistro(eventos);
  if (consultas >= TENTATIVAS_DA_RECONCILIACAO) return "DESISTIU";
  if (!ultima) return "AGORA";
  return agora - ultima.getTime() >= esperaDaReconciliacao(consultas) ? "AGORA" : "ESPERAR";
}

/**
 * Notas autorizadas com o evento de cancelamento registrado (135/155/573) e sem a gravação: consulta e conclui.
 * Quem conclui, na trilha, é quem pediu o cancelamento; o supervisor fica vazio (o PIN não é guardado).
 */
/** Desistência: uma ocorrência só (a nota sai da fila), com o que a SEFAZ respondeu, para o contador conferir no portal. */
async function entregarAoContador(nota: NotaFiscal, eventos: Array<EventoResumido & { autorId: string | null }>) {
  const registro = [...eventos].reverse().find((e) => e.tipo === "CANCELAMENTO" && e.cStat !== null && SEFAZ_TEM_O_CANCELAMENTO.includes(e.cStat));
  const autor: Autor = { userId: registro?.autorId ?? nota.emitidaPorId, ipAddress: null, userAgent: "reconciliacao-cancelamento-nfce" };
  try {
    await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT "id" FROM "NotaFiscal" WHERE "id" = ${nota.id} FOR UPDATE`;
      if (await tx.fiscalOcorrencia.count({ where: { notaId: nota.id, tipo: "CANCELAMENTO_NAO_CONFIRMADO" } }) > 0) return;
      const ocorrencia = await tx.fiscalOcorrencia.create({
        data: {
          notaId: nota.id, tipo: "CANCELAMENTO_NAO_CONFIRMADO", registradaPorId: autor.userId,
          motivo: `A SEFAZ respondeu ${registro?.cStat ?? "?"} ao cancelamento, mas ${TENTATIVAS_DA_RECONCILIACAO} consultas não o mostraram. Conferir a nota no portal da SEFAZ.`,
          detalhe: { serie: nota.serie, numero: nota.numero, chave: nota.chave, cStatDoEvento: registro?.cStat ?? null, respondidoEm: registro?.em.toISOString() ?? null, consultas: TENTATIVAS_DA_RECONCILIACAO },
        },
      });
      await registrarNaTrilha(tx, autor, {
        acao: "PDV_OCORRENCIA_FISCAL", entidade: "FiscalOcorrencia", entidadeId: ocorrencia.id,
        depois: { tipo: ocorrencia.tipo, notaId: nota.id, serie: nota.serie, numero: nota.numero },
      });
    });
    console.error(`[nfce] cancelamento da nota ${nota.id} não confirmado pela consulta: entregue ao contador como ocorrência.`);
  } catch (erro) {
    console.error(`[nfce] ocorrência do cancelamento não confirmado da nota ${nota.id} falhou:`, erro instanceof Error ? erro.message : erro);
  } finally {
    void copiarTrilhaParaErp();
  }
}

export async function reconciliarCancelamentos(agora = Date.now()): Promise<number> {
  const candidatas = await prisma.notaFiscal.findMany({
    where: {
      estado: "AUTORIZADA", canceladaEm: null, eventos: { some: { tipo: "CANCELAMENTO", cStat: { in: SEFAZ_TEM_O_CANCELAMENTO } } },
      // A que já foi entregue ao contador sai da fila.
      ocorrencias: { none: { tipo: "CANCELAMENTO_NAO_CONFIRMADO" } },
    },
    include: { eventos: { where: { tipo: { in: ["CANCELAMENTO", "CONSULTA"] } }, select: { tipo: true, cStat: true, em: true, autorId: true }, orderBy: { em: "asc" } } },
    take: 200, orderBy: { updatedAt: "asc" },
  });
  const naVez = [];
  for (const n of candidatas) {
    const vez = naVezDaReconciliacao(n.eventos, agora);
    if (vez === "DESISTIU") await entregarAoContador(n, n.eventos);
    if (vez === "AGORA") naVez.push(n);
  }
  for (const { eventos, ...nota } of naVez.slice(0, 20)) {
    try {
      const pedido = [...eventos].reverse().find((e) => e.tipo === "CANCELAMENTO" && e.cStat !== null && SEFAZ_TEM_O_CANCELAMENTO.includes(e.cStat));
      const autor: Autor = { userId: pedido?.autorId ?? nota.emitidaPorId, ipAddress: null, userAgent: "reconciliacao-cancelamento-nfce" };
      await umaPorConta(nota.parteId ?? nota.pedidoId, async () => {
        const atual = await buscarNota(nota.id);
        if (atual.estado !== "AUTORIZADA" || atual.canceladaEm) return;
        const registro = await cancelamentoNaSefaz(atual, autor);
        if (!registro) return;
        const justificativa = justificativaDoRegistro(registro, "Cancelamento registrado na SEFAZ");
        await gravarCancelamento(atual, registro, { clientId: randomUUID(), justificativa, supervisorId: null, reconciliado: true }, autor);
      });
    } catch (erro) {
      console.error(`[nfce] reconciliação do cancelamento da nota ${nota.id} falhou:`, erro instanceof Error ? erro.message : erro);
    } finally {
      void copiarTrilhaParaErp();
    }
  }
  return naVez.length;
}
