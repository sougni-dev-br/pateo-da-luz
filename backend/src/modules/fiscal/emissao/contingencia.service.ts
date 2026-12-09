// Depois da contingência offline (Fase 2 (e), plano §7.3 e D-F2-11 revisada). Rotina em segundo plano:
//   1. transmite as notas CONTINGENCIA_PENDENTE assim que a SEFAZ responde (prazo: fim do dia útil seguinte);
//   2. resolve a tentativa SUBSTITUIDA (transmitida sem resposta) consultando a SEFAZ:
//      - não consta (em consultas separadas) → DESCARTADA e o número vira lacuna (em SP não há inutilização);
//      - autorizada e a contingência também → a original tem de ser cancelada por substituição (evento 110112):
//        até esse evento existir no PDV, vira ocorrência para o contador, com o prazo de 168 h;
//      - autorizada e a contingência recusada → a original é a nota da conta; a contingência sai e o número dela vira lacuna.
// A SEFAZ nunca é chamada dentro de transação; uma nota com erro não para as outras.
import type { NotaFiscal } from "@prisma/client";

import { prisma } from "../../../config/database.js";
import type { Tx } from "../../pdv/pedido.base.js";
import { conflito, naoEncontrado, type Autor } from "../../pdv/pdv.erros.js";
import { copiarTrilhaParaErp, registrarNaTrilha } from "../../pdv/trilha.service.js";
import { autorizarNfce, consultarNfce, FalhaDeComunicacao, montarProcNfe, RECUSA_PASSAGEIRA, type Protocolo, type RetornoDaConsulta } from "../sefaz.js";
import { transporteDoAmbiente } from "../sefaz-simulada.js";
import {
  adiar, comprimir, CONSULTAS_ANTES_DE_DESCARTAR, credenciais, emitenteParaEmitir, eventoDaNota, gravarAutorizacao, gravarRecusa,
  umaPorConta, xmlDe, type SituacaoDaNota,
} from "./emissao.service.js";

type Autorizacao = Protocolo & { cStat: number; xMotivo: string };

/** Espera mínima entre duas tentativas para a mesma nota. */
export const ESPERA_ENTRE_TENTATIVAS_MS = 60_000;
/** Notas tratadas por rodada (cada uma pode esperar o timeout da SEFAZ). */
const POR_RODADA = 20;
/** A mesma chave já está na SEFAZ (uma transmissão anterior passou sem a resposta chegar). */
const DUPLICIDADE = 204;
/** Até aqui a rotina insiste no intervalo normal; depois espaça. */
const CONSULTAS_SEM_ESPACAR = 5;
const ESPERA_MAXIMA_DA_DUPLICIDADE_MS = 30 * 60_000;
/** Cancelamento por substituição: até 168 h depois da autorização da original (MOC, evento 110112; rejeição 501). */
export const PRAZO_DA_SUBSTITUICAO_MS = 168 * 3_600_000;

const autorDaRotina = (nota: Pick<NotaFiscal, "emitidaPorId">): Autor => ({ userId: nota.emitidaPorId, ipAddress: null, userAgent: "contingencia-nfce" });

async function credencial(ambiente: NotaFiscal["ambiente"]) {
  const emitente = await emitenteParaEmitir(prisma);
  return { credencial: (await credenciais(prisma, emitente, false)).credencial, transporte: transporteDoAmbiente(ambiente) };
}

// ── 1. Transmitir ───────────────────────────────────────────────────────────

/** Uma transmissão da nota em contingência. Chamada dentro de `umaPorConta`. */
async function transmitirUma(nota: NotaFiscal, autor: Autor): Promise<SituacaoDaNota> {
  const { credencial: cred, transporte } = await credencial(nota.ambiente);
  await prisma.notaFiscal.update({ where: { id: nota.id }, data: { tentativas: { increment: 1 } } });
  await eventoDaNota(prisma, nota.id, "TRANSMISSAO_CONTINGENCIA", { autorId: autor.userId });
  let r;
  try {
    r = await autorizarNfce(xmlDe(nota.xmlAssinadoGz), nota.numero, nota.ambiente, cred, transporte);
  } catch (erro) {
    if (!(erro instanceof FalhaDeComunicacao)) throw erro;
    await eventoDaNota(prisma, nota.id, "ERRO_COMUNICACAO", { xMotivo: erro.message, autorId: autor.userId });
    await adiar(nota.id);
    return "CONTINGENCIA";
  }
  await eventoDaNota(prisma, nota.id, "RETORNO", { cStat: r.cStat, xMotivo: r.xMotivo, xml: r.resposta, autorId: autor.userId, protocolo: "protocolo" in r ? r.protocolo : undefined });
  if (r.situacao === "AUTORIZADA") {
    await gravarAutorizacao(nota, r, autor);
    return "AUTORIZADA";
  }
  if (r.situacao === "DENEGADA") {
    // A conta já fechou com esta nota: sem ela, a venda fica sem documento válido. O contador precisa saber.
    // A ocorrência antes: se o servidor cair no meio, a nota segue pendente e a próxima rodada repete (a ocorrência é única).
    await contingenciaRecusada(nota, r, autor);
    await gravarRecusa(nota, r, r, autor);
    return "DENEGADA";
  }
  if (r.cStat === DUPLICIDADE) return conferirNaConsulta(nota, autor, cred, transporte);
  // A nota não tem defeito (serviço sobrecarregado ou erro da SEFAZ): tenta de novo na próxima rodada.
  if (RECUSA_PASSAGEIRA.has(r.cStat)) {
    await adiar(nota.id);
    return "CONTINGENCIA";
  }
  // Recusa definitiva, inclusive 539: a contingência tem número próprio (o da tentativa fica ocupado), então a
  // duplicidade não vem da original; vem de outro emissor na mesma série ou de numeração fora de ordem.
  await prisma.notaFiscal.update({ where: { id: nota.id }, data: { cStat: r.cStat, xMotivo: r.xMotivo.slice(0, 500) } });
  await contingenciaRecusada(nota, r, autor);
  return "REJEITADA";
}

async function conferirNaConsulta(nota: NotaFiscal, autor: Autor, cred: Awaited<ReturnType<typeof credencial>>["credencial"], transporte: ReturnType<typeof transporteDoAmbiente>): Promise<SituacaoDaNota> {
  try {
    const c = await consultarNfce(nota.chave, nota.ambiente, cred, transporte);
    await eventoDaNota(prisma, nota.id, "CONSULTA", { cStat: c.cStat, xMotivo: c.xMotivo, xml: c.resposta, autorId: autor.userId, protocolo: "protocolo" in c ? c.protocolo : undefined });
    if (c.situacao === "AUTORIZADA") {
      await gravarAutorizacao(nota, c, autor);
      return "AUTORIZADA";
    }
  } catch (erro) {
    if (!(erro instanceof FalhaDeComunicacao)) throw erro;
    await eventoDaNota(prisma, nota.id, "ERRO_COMUNICACAO", { xMotivo: `consulta: ${erro.message}`, autorId: autor.userId });
  }
  await adiar(nota.id);
  return "CONTINGENCIA";
}

/** O XML assinado não se refaz no PDV (a chave e o XML são fixos): a nota recusada vai para o contador. */
async function contingenciaRecusada(nota: NotaFiscal, r: { cStat: number; xMotivo: string }, autor: Autor) {
  await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT "id" FROM "NotaFiscal" WHERE "id" = ${nota.id} FOR UPDATE`;
    if (await tx.fiscalOcorrencia.count({ where: { notaId: nota.id, tipo: "CONTINGENCIA_RECUSADA" } }) > 0) return;
    await novaOcorrencia(tx, nota, "CONTINGENCIA_RECUSADA", autor,
      `A SEFAZ recusou a nota ${nota.numero}, emitida em contingência: ${r.cStat} ${r.xMotivo}`.slice(0, 500),
      { cStat: r.cStat, prazoTransmissaoAte: nota.prazoTransmissaoAte?.toISOString() ?? null });
  });
}

async function novaOcorrencia(
  tx: Tx, nota: Pick<NotaFiscal, "id" | "serie" | "numero" | "chave">, tipo: "CONTINGENCIA_RECUSADA" | "ORIGINAL_AUTORIZADA_NA_CONTINGENCIA",
  autor: Autor, motivo: string, detalhe: Record<string, unknown>,
) {
  const ocorrencia = await tx.fiscalOcorrencia.create({
    data: { notaId: nota.id, tipo, motivo, registradaPorId: autor.userId, detalhe: { serie: nota.serie, numero: nota.numero, chave: nota.chave, ...detalhe } },
  });
  await registrarNaTrilha(tx, autor, {
    acao: "PDV_OCORRENCIA_FISCAL", entidade: "FiscalOcorrencia", entidadeId: ocorrencia.id,
    depois: { tipo, notaId: nota.id, serie: nota.serie, numero: nota.numero },
  });
}

/** "Transmitir agora" do Caixa: a mesma transmissão da rotina, sem esperar a próxima rodada. */
export async function transmitirContingenciaAgora(notaId: string, autor: Autor): Promise<SituacaoDaNota> {
  const nota = await prisma.notaFiscal.findUnique({ where: { id: notaId }, select: { pedidoId: true, parteId: true } });
  if (!nota) throw naoEncontrado("Cupom");
  return umaPorConta(nota.parteId ?? nota.pedidoId, async () => {
    const atual = await prisma.notaFiscal.findUniqueOrThrow({ where: { id: notaId } });
    if (atual.estado === "AUTORIZADA") return "AUTORIZADA";
    if (atual.estado !== "CONTINGENCIA_PENDENTE") throw conflito("Este cupom não está em contingência.");
    if (atual.cStat !== null) throw conflito("A SEFAZ já recusou esta nota em contingência: ela está nas ocorrências do contador.");
    return transmitirUma(atual, autor);
  });
}

/**
 * "Duplicidade" na transmissão que a consulta não confirma é incoerência da SEFAZ: a nota segue pendente, mas depois de
 * algumas voltas a espera dobra até o teto, para não repetir a cada minuto para sempre. SEFAZ fora do ar não conta (não
 * chega a haver consulta): essa continua a cada rodada, por causa do prazo.
 */
async function aindaEspera(nota: NotaFiscal, agora: number): Promise<boolean> {
  const consultas = await prisma.notaFiscalEvento.count({ where: { notaId: nota.id, tipo: "CONSULTA" } });
  const excesso = consultas - CONSULTAS_SEM_ESPACAR;
  if (excesso <= 0) return false;
  const espera = Math.min(ESPERA_ENTRE_TENTATIVAS_MS * 2 ** excesso, ESPERA_MAXIMA_DA_DUPLICIDADE_MS);
  return agora - nota.updatedAt.getTime() < espera;
}

export async function transmitirContingencias(agora = Date.now()): Promise<number> {
  const pendentes = await prisma.notaFiscal.findMany({
    where: { estado: "CONTINGENCIA_PENDENTE", cStat: null, updatedAt: { lte: new Date(agora - ESPERA_ENTRE_TENTATIVAS_MS) } },
    orderBy: { createdAt: "asc" }, take: POR_RODADA * 5,
  });
  let tratadas = 0;
  for (const nota of pendentes) {
    if (tratadas >= POR_RODADA) break;
    try {
      // As que ainda esperam não ocupam a vez das outras.
      if (await aindaEspera(nota, agora)) continue;
      tratadas += 1;
      await umaPorConta(nota.parteId ?? nota.pedidoId, async () => {
        const atual = await prisma.notaFiscal.findUnique({ where: { id: nota.id } });
        if (atual?.estado === "CONTINGENCIA_PENDENTE" && atual.cStat === null) await transmitirUma(atual, autorDaRotina(atual));
      });
    } catch (erro) {
      console.error(`[nfce] transmissão da contingência ${nota.id} falhou:`, erro instanceof Error ? erro.message : erro);
    }
  }
  return tratadas;
}

// ── 2. Resolver a tentativa substituída ─────────────────────────────────────

/** Vez da tentativa: depois que a contingência teve resposta (autorizada, denegada ou recusada); antes disso não há o que decidir. */
const contingenciaRespondida = (c: Pick<NotaFiscal, "estado" | "cStat"> | null) =>
  Boolean(c && (c.estado === "AUTORIZADA" || c.estado === "DENEGADA" || (c.estado === "CONTINGENCIA_PENDENTE" && c.cStat !== null)));

async function resolverUma(original: NotaFiscal, contingencia: NotaFiscal, autor: Autor) {
  const { credencial: cred, transporte } = await credencial(original.ambiente);
  let c: RetornoDaConsulta;
  try {
    c = await consultarNfce(original.chave, original.ambiente, cred, transporte);
  } catch (erro) {
    if (!(erro instanceof FalhaDeComunicacao)) throw erro;
    await eventoDaNota(prisma, original.id, "ERRO_COMUNICACAO", { xMotivo: `consulta: ${erro.message}`, autorId: autor.userId });
    await adiar(original.id);
    return;
  }
  await eventoDaNota(prisma, original.id, "CONSULTA", { cStat: c.cStat, xMotivo: c.xMotivo, xml: c.resposta, autorId: autor.userId, protocolo: "protocolo" in c ? c.protocolo : undefined });
  if (c.situacao === "AUTORIZADA") return contingencia.estado === "AUTORIZADA" ? duasAutorizadas(original, contingencia, c, autor) : originalVale(original, contingencia, c, autor);
  if (c.situacao === "NAO_CONSTA") return naoConsta(original, contingencia, c, autor);
  if (c.situacao === "DENEGADA" || c.situacao === "CANCELADA") return encerrar(original, c.situacao, c, autor);
  await adiar(original.id);
}

/** Não consta em consultas separadas: a tentativa nunca chegou; o número dela vira lacuna. */
async function naoConsta(original: NotaFiscal, contingencia: NotaFiscal, c: { cStat: number; xMotivo: string }, autor: Autor) {
  const vezes = await prisma.notaFiscalEvento.count({ where: { notaId: original.id, tipo: "CONSULTA", cStat: c.cStat } });
  if (vezes < CONSULTAS_ANTES_DE_DESCARTAR) {
    await adiar(original.id);
    return;
  }
  await prisma.$transaction(async (tx) => {
    const atual = await tx.notaFiscal.findUniqueOrThrow({ where: { id: original.id } });
    if (atual.estado !== "SUBSTITUIDA") return;
    await tx.notaFiscal.update({ where: { id: original.id }, data: { estado: "DESCARTADA", cStat: c.cStat, xMotivo: c.xMotivo.slice(0, 500) } });
    await lacuna(tx, original, "RESERVADO_NAO_USADO", `Transmitida sem resposta e não recebida pela SEFAZ; a venda saiu na contingência nº ${contingencia.numero}.`, autor);
  });
}

/** Denegada ou cancelada por fora: a tentativa não vale; a conta segue com a contingência. */
async function encerrar(original: NotaFiscal, estado: "DENEGADA" | "CANCELADA", c: Autorizacao, autor: Autor) {
  await prisma.$transaction(async (tx) => {
    const atual = await tx.notaFiscal.findUniqueOrThrow({ where: { id: original.id } });
    if (atual.estado !== "SUBSTITUIDA") return;
    await tx.notaFiscal.update({ where: { id: original.id }, data: { estado, cStat: c.cStat, xMotivo: c.xMotivo.slice(0, 500), protocolo: c.protocolo } });
    if (estado === "DENEGADA") await lacuna(tx, original, "DENEGADA", `${c.cStat} ${c.xMotivo}`, autor);
  });
}

/** As duas autorizadas: a original precisa do cancelamento por substituição (110112). Até ele existir no PDV, o contador faz. */
async function duasAutorizadas(original: NotaFiscal, contingencia: NotaFiscal, c: Autorizacao, autor: Autor) {
  const limite = new Date(c.recebidaEm.getTime() + PRAZO_DA_SUBSTITUICAO_MS);
  await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT "id" FROM "NotaFiscal" WHERE "id" = ${original.id} FOR UPDATE`;
    const atual = await tx.notaFiscal.findUniqueOrThrow({ where: { id: original.id } });
    if (atual.estado !== "SUBSTITUIDA") return;
    if (await tx.fiscalOcorrencia.count({ where: { notaId: original.id, tipo: "ORIGINAL_AUTORIZADA_NA_CONTINGENCIA" } }) > 0) return;
    await tx.notaFiscal.update({
      where: { id: original.id },
      data: {
        cStat: c.cStat, xMotivo: c.xMotivo.slice(0, 500), protocolo: c.protocolo, autorizadaEm: c.recebidaEm,
        xmlAutorizadoGz: comprimir(montarProcNfe(xmlDe(original.xmlAssinadoGz), c.protNFe)),
      },
    });
    await novaOcorrencia(tx, original, "ORIGINAL_AUTORIZADA_NA_CONTINGENCIA", autor,
      `A nota ${original.numero} foi autorizada pela SEFAZ sem a resposta chegar, e a venda também saiu na contingência nº ${contingencia.numero}. `
      + `Cancelar a nº ${original.numero} por substituição (evento 110112, referenciando a nº ${contingencia.numero}) até ${limite.toISOString()}.`,
      { chaveDaContingencia: contingencia.chave, numeroDaContingencia: contingencia.numero, protocolo: c.protocolo, cancelarAte: limite.toISOString() });
  });
}

/** Original autorizada e contingência recusada ou denegada: a original é a nota da conta (a venda volta a ter nota válida). */
async function originalVale(original: NotaFiscal, contingencia: NotaFiscal, c: Autorizacao, autor: Autor) {
  await gravarAutorizacao(original, c, autor, async (tx) => {
    // Denegada já saiu de cena e já tem a lacuna. Recusada: sai antes (uma nota viva por conta) e o número vira lacuna.
    if (contingencia.estado !== "CONTINGENCIA_PENDENTE") return;
    await tx.notaFiscal.update({ where: { id: contingencia.id }, data: { estado: "REJEITADA" } });
    await lacuna(tx, contingencia, "ABANDONADA_COM_MOTIVO", `Contingência recusada (${contingencia.cStat ?? "?"}): a nota nº ${original.numero}, transmitida antes, foi autorizada e vale para a venda.`, autor);
  });
}

async function lacuna(tx: Tx, nota: Pick<NotaFiscal, "modelo" | "serie" | "ambiente" | "numero">, motivo: "RESERVADO_NAO_USADO" | "DENEGADA" | "ABANDONADA_COM_MOTIVO", observacao: string, autor: Autor) {
  const chave = { modelo: nota.modelo, serie: nota.serie, ambiente: nota.ambiente, numero: nota.numero };
  if (await tx.fiscalLacuna.findUnique({ where: { modelo_serie_ambiente_numero: chave }, select: { id: true } })) return;
  await tx.fiscalLacuna.create({ data: { ...chave, motivo, observacao: observacao.slice(0, 500), registradaPorId: autor.userId } });
}

export async function resolverSubstituidas(agora = Date.now()): Promise<number> {
  const substituidas = await prisma.notaFiscal.findMany({
    where: {
      estado: "SUBSTITUIDA", updatedAt: { lte: new Date(agora - ESPERA_ENTRE_TENTATIVAS_MS) },
      ocorrencias: { none: { tipo: "ORIGINAL_AUTORIZADA_NA_CONTINGENCIA" } },
    },
    orderBy: { updatedAt: "asc" }, take: POR_RODADA * 5,
  });
  let tratadas = 0;
  for (const original of substituidas) {
    if (tratadas >= POR_RODADA) break;
    const contingencia = await prisma.notaFiscal.findFirst({ where: { substituiNotaId: original.id, tipoEmissao: "CONTINGENCIA_OFFLINE" }, orderBy: { createdAt: "desc" } });
    if (!contingencia || !contingenciaRespondida(contingencia)) continue;
    tratadas += 1;
    try {
      await umaPorConta(original.parteId ?? original.pedidoId, async () => {
        const [o, ct] = await Promise.all([
          prisma.notaFiscal.findUnique({ where: { id: original.id } }),
          prisma.notaFiscal.findUnique({ where: { id: contingencia.id } }),
        ]);
        if (o?.estado === "SUBSTITUIDA" && ct && contingenciaRespondida(ct)) await resolverUma(o, ct, autorDaRotina(o));
      });
    } catch (erro) {
      console.error(`[nfce] resolução da nota substituída ${original.id} falhou:`, erro instanceof Error ? erro.message : erro);
    }
  }
  return tratadas;
}

/** Uma rodada: primeiro transmite (a tentativa só se resolve depois da resposta à contingência). */
export async function cuidarDasContingencias(agora = Date.now()) {
  try {
    const transmitidas = await transmitirContingencias(agora);
    const resolvidas = await resolverSubstituidas(agora);
    return { transmitidas, resolvidas };
  } finally {
    // Fora de requisição não há o middleware que copia a trilha para o AuditLog do ERP.
    void copiarTrilhaParaErp();
  }
}
