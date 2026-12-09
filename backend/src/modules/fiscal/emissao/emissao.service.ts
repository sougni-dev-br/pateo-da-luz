// Ciclo da NFC-e da conta (plano da Fase 2, §7.3). A SEFAZ nunca é chamada dentro de transação do banco:
//   1. transação curta: conta em AGUARDANDO_NOTA, número reservado, nota montada, assinada, validada e gravada (ENVIADA);
//   2. fora de transação: envio síncrono;
//   3. transação curta: grava o resultado (autorizada fecha a conta; rejeitada e denegada deixam a conta esperando).
// Sem resposta, consulta pela chave antes de qualquer outra coisa. Se nem a consulta responde, a conta fecha em
// contingência offline com o PRÓXIMO número (D-F2-11): contingencia.service.ts transmite depois e resolve a tentativa.
import { randomUUID } from "node:crypto";
import { gunzipSync, gzipSync } from "node:zlib";

import type { FiscalAmbiente, FiscalEmitente, NotaFiscal, NotaEventoTipo } from "@prisma/client";

import { prisma } from "../../../config/database.js";
import { concluirDivisaoSeCompleta } from "../../pdv/divisao.base.js";
import { registrarEvento } from "../../pdv/evento.service.js";
import type { Tx } from "../../pdv/pedido.base.js";
import { conflito, ErroDoPdv, naoEncontrado, type Autor } from "../../pdv/pdv.erros.js";
import { copiarTrilhaParaErp, registrarNaTrilha } from "../../pdv/trilha.service.js";
import { producaoLiberada } from "../cadastros.service.js";
import { ChaveMestraAusente, decifrar } from "../cifra.js";
import { credencialDoPfx } from "../nfce/assinar.js";
import { PedidoFiscalInvalido } from "../nfce/montar.js";
import { gerarNfce, XmlForaDoSchema } from "../nfce/nota.js";
import { PagamentosNaoFecham } from "../nfce/pagamentos.js";
import { protegerSegredo } from "../nfce/segredo.js";
import { CertificadoInvalido } from "../certificado.js";
import type { Contingencia } from "../nfce/tipos.js";
import { autorizarNfce, consultarNfce, FalhaDeComunicacao, montarProcNfe, RECUSA_PASSAGEIRA, type Protocolo, type RetornoDaAutorizacao } from "../sefaz.js";
import { transporteDoAmbiente } from "../sefaz-simulada.js";
import { JANELA_DA_CONTINGENCIA_MS, JUSTIFICATIVA_DA_CONTINGENCIA, prazoDeTransmissao } from "./contingencia.prazo.js";
import { montarPedidoFiscal, type ContaParaNota } from "./pedido-fiscal.js";

const MODELO = 65;
/** Cancelamento da NFC-e: 30 minutos depois da autorização (Ajuste SINIEF 19/16, cl. 15ª). */
const PRAZO_CANCELAMENTO_MS = 30 * 60_000;
/** Nota montada há mais que isto não é reenviada como está: a NFC-e recusa emissão atrasada (conferir o limite no MOC). */
export const ATRASO_MAXIMO_MS = 5 * 60_000;
/** Rejeição por duplicidade da mesma chave: a nota pode ter sido autorizada antes; a consulta decide. */
const DUPLICIDADE = 204;
/** Mesmo número já autorizado com OUTRA chave: uma nota anterior da conta (descartada cedo demais) pode ter passado. */
const DUPLICIDADE_OUTRA_CHAVE = 539;
/** "Não consta" precisa se repetir em consultas separadas antes de descartar a nota (a SEFAZ pode demorar a refletir). */
export const CONSULTAS_ANTES_DE_DESCARTAR = 2;
/** Espera máxima entre duas tentativas da rotina de recuperação para a mesma nota. */
const ESPERA_MAXIMA_RECUPERACAO_MS = 30 * 60_000;

export type SituacaoDaNota = "AUTORIZADA" | "REJEITADA" | "DENEGADA" | "PENDENTE" | "CONTINGENCIA";

// ── Uma emissão por conta (ou por parte da conta dividida) de cada vez (o servidor da loja é um processo só: plano de arquitetura §6) ───
const emAndamento = new Map<string, Promise<unknown>>();
export async function umaPorConta<T>(chave: string, acao: () => Promise<T>): Promise<T> {
  const anterior = emAndamento.get(chave) ?? Promise.resolve();
  const atual = anterior.catch(() => undefined).then(acao);
  emAndamento.set(chave, atual);
  try {
    return await atual;
  } finally {
    if (emAndamento.get(chave) === atual) emAndamento.delete(chave);
  }
}

export async function emissaoLigada(db: Tx | typeof prisma = prisma): Promise<boolean> {
  const config = await db.pdvConfiguracao.findUnique({ where: { id: "unica" }, select: { emitirNfce: true } });
  return Boolean(config?.emitirNfce);
}

// ── Segredos ────────────────────────────────────────────────────────────────
export async function credenciais(db: Tx | typeof prisma, emitente: FiscalEmitente, comCsc: boolean) {
  const cert = await db.fiscalCertificado.findFirst({ where: { ativo: true } });
  if (!cert) throw conflito("Envie o certificado digital do emitente antes de emitir NFC-e.");
  if (cert.validoAte <= new Date()) throw conflito("O certificado digital do emitente venceu. Envie o novo.");
  try {
    const pfx = decifrar(cert.pfxCifrado, { tabela: "FiscalCertificado", id: cert.id, campo: "pfx" });
    const senha = decifrar(cert.senhaCifrada, { tabela: "FiscalCertificado", id: cert.id, campo: "senha" }).toString("utf8");
    const credencial = credencialDoPfx(pfx, senha);
    if (!comCsc) return { credencial, csc: null };
    const producao = emitente.ambiente === "PRODUCAO";
    const idCsc = producao ? emitente.idCscProducao : emitente.idCscHomologacao;
    const cifrado = producao ? emitente.cscProducaoCifrado : emitente.cscHomologacaoCifrado;
    if (!idCsc || !cifrado) throw conflito(`Cadastre o CSC de ${producao ? "produção" : "homologação"} antes de emitir NFC-e.`);
    const codigo = decifrar(cifrado, { tabela: "FiscalEmitente", id: "unico", campo: producao ? "cscProducao" : "cscHomologacao" }).toString("utf8");
    return { credencial, csc: protegerSegredo({ id: idCsc, codigo }) };
  } catch (erro) {
    if (erro instanceof ChaveMestraAusente) throw new ErroDoPdv(503, `${erro.message} Peça ao responsável pelo servidor.`);
    if (erro instanceof CertificadoInvalido) throw conflito("O certificado digital guardado não abriu. Envie o certificado de novo.");
    throw erro;
  }
}

export async function emitenteParaEmitir(db: Tx | typeof prisma): Promise<FiscalEmitente> {
  const emitente = await db.fiscalEmitente.findUnique({ where: { id: "unico" } });
  if (!emitente) throw conflito("Cadastre o emitente da NFC-e antes de emitir.");
  if (emitente.ambiente === "PRODUCAO" && !producaoLiberada()) throw conflito("A emissão em produção não está liberada neste servidor.");
  return emitente;
}

// ── Passo 1: preparar (dentro da transação do fechamento) ───────────────────
async function reservarNumero(tx: Tx, serie: number, ambiente: FiscalAmbiente): Promise<number> {
  await tx.$executeRaw`
    INSERT INTO "FiscalNumeracao" ("id", "modelo", "serie", "ambiente", "proximoNumero", "atualizadoEm")
    VALUES (${randomUUID()}, ${MODELO}, ${serie}, ${ambiente}::"FiscalAmbiente", 1, now())
    ON CONFLICT ("modelo", "serie", "ambiente") DO NOTHING`;
  const [linha] = await tx.$queryRaw<Array<{ id: string; proximoNumero: number }>>`
    SELECT "id", "proximoNumero" FROM "FiscalNumeracao"
    WHERE "modelo" = ${MODELO} AND "serie" = ${serie} AND "ambiente" = ${ambiente}::"FiscalAmbiente" FOR UPDATE`;
  await tx.fiscalNumeracao.update({ where: { id: linha.id }, data: { proximoNumero: { increment: 1 } } });
  return linha.proximoNumero;
}

function erroDoMotor(erro: unknown): never {
  if (erro instanceof PedidoFiscalInvalido || erro instanceof PagamentosNaoFecham) throw conflito(`A nota não pode ser emitida: ${erro.message}`);
  if (erro instanceof XmlForaDoSchema) throw conflito(`A nota não passou na validação oficial: ${erro.erros.slice(0, 3).join(" | ")}`);
  throw erro;
}

/** A conta inteira (sem divisão) como a nota pede, com o rateio gravado no fechamento. */
async function contaInteira(tx: Tx, pedidoId: string): Promise<ContaParaNota> {
  const conta = await tx.pdvPedido.findUnique({
    where: { id: pedidoId },
    include: {
      itens: { where: { status: "ATIVO" }, orderBy: { lancadoEm: "asc" }, include: { modificadores: true, produto: { include: { fiscal: true } } } },
      pagamentos: { where: { status: "APROVADO", parteId: null }, orderBy: { lancadoEm: "asc" } },
    },
  });
  if (!conta) throw naoEncontrado("Pedido");
  return { ...conta, itens: conta.itens.map((i) => ({ ...i, fiscal: i.produto.fiscal })) };
}

/** A parte da conta dividida: a fração de cada item gravada na divisão, os pagamentos, o troco e o CPF da parte. */
async function contaDaParte(tx: Tx, pedidoId: string, parteId: string): Promise<ContaParaNota> {
  const parte = await tx.pdvParte.findUnique({
    where: { id: parteId },
    include: {
      itens: { include: { item: { include: { modificadores: true, produto: { include: { fiscal: true } } } } } },
      pagamentos: { where: { status: "APROVADO" }, orderBy: { lancadoEm: "asc" } },
    },
  });
  if (!parte || parte.pedidoId !== pedidoId) throw naoEncontrado("Parte da conta");
  const itens = [...parte.itens]
    .sort((a, b) => a.item.lancadoEm.getTime() - b.item.lancadoEm.getTime() || a.item.id.localeCompare(b.item.id))
    .map((f) => ({
      ...f.item, fiscal: f.item.produto.fiscal, valorBruto: f.valorBruto, descontoRateado: f.desconto, acrescimoRateado: f.acrescimo,
      taxaServicoRateada: f.taxaServico, quantidadeFiscal: f.quantidadeFiscal, valorUnitarioFiscal: f.valorUnitarioFiscal,
    }));
  return {
    itens, pagamentos: parte.pagamentos, trocoValor: parte.trocoValor, taxaServicoValor: parte.taxaServico,
    consumidorDocumento: parte.consumidorDocumento, consumidorTipo: parte.consumidorTipo,
  };
}

/** Emissão em contingência: `reusarNumero` só quando a nota anterior nunca foi transmitida (MOC, Contingência NFC-e, seção 4). */
export type EmissaoEmContingencia = Contingencia & { reusarNumero: boolean };

/**
 * Monta, assina, valida e grava a nota como ENVIADA. `reaproveitar` mantém o número (nota anterior rejeitada ou descartada).
 * Com `parteId`, a nota é da parte da conta dividida (cada pessoa com a sua nota).
 * Com `contingencia`, sai com tpEmis 9 como CONTINGENCIA_PENDENTE, a transmitir até o fim do dia útil seguinte.
 */
export async function prepararNota(
  tx: Tx, pedidoId: string, autor: Autor, anterior?: Pick<NotaFiscal, "id" | "numero" | "serie" | "ambiente" | "modelo">, parteId: string | null = null,
  contingencia: EmissaoEmContingencia | null = null,
): Promise<string> {
  const emitente = await emitenteParaEmitir(tx);
  const { credencial, csc } = await credenciais(tx, emitente, true);
  const conta = parteId ? await contaDaParte(tx, pedidoId, parteId) : await contaInteira(tx, pedidoId);
  const ncms = [...new Set(conta.itens.map((i) => i.fiscal?.ncm).filter((n): n is string => Boolean(n)))];
  const hoje = new Date();
  const tributos = ncms.length === 0 ? [] : await tx.fiscalTributoAproximado.findMany({
    where: { ncm: { in: ncms }, ex: "", vigenciaInicio: { lte: hoje }, vigenciaFim: { gte: hoje } },
    orderBy: { importadoEm: "desc" }, distinct: ["ncm"],
  });
  // O número da nota recusada só se reaproveita na mesma série e ambiente; se o cadastro mudou, ele vira lacuna.
  const podeReusar = !contingencia || contingencia.reusarNumero;
  const reaproveitar = podeReusar && anterior && anterior.serie === emitente.serieNfce && anterior.ambiente === emitente.ambiente ? anterior : undefined;
  // Na contingência com número novo, o número da tentativa não vira lacuna: ela fica SUBSTITUIDA até a SEFAZ dizer o que houve.
  if (anterior && !reaproveitar && podeReusar) await lacunaDoNumeroAbandonado(tx, anterior, autor);
  const serie = reaproveitar?.serie ?? emitente.serieNfce;
  const numero = reaproveitar?.numero ?? await reservarNumero(tx, serie, emitente.ambiente);
  const emissao = new Date();
  let gerada;
  try {
    const pedidoFiscal = {
      ...montarPedidoFiscal(conta, emitente, { serie, numero, emissao }, tributos),
      contingencia: contingencia ? { inicio: contingencia.inicio, justificativa: contingencia.justificativa } : null,
    };
    gerada = await gerarNfce(pedidoFiscal, credencial, csc!);
  } catch (erro) {
    erroDoMotor(erro);
  }
  const nota = await tx.notaFiscal.create({
    data: {
      pedidoId, parteId, modelo: MODELO, serie, numero, ambiente: emitente.ambiente, tipoEmissao: contingencia ? "CONTINGENCIA_OFFLINE" : "NORMAL",
      chave: gerada.chave, codigoNumerico: gerada.codigoNumerico, estado: contingencia ? "CONTINGENCIA_PENDENTE" : "ENVIADA",
      substituiNotaId: anterior?.id ?? null, valor: gerada.valorNota,
      ...(contingencia ? { dhCont: contingencia.inicio, xJust: contingencia.justificativa, prazoTransmissaoAte: prazoDeTransmissao(emissao) } : {}),
      xmlAssinadoGz: gzipSync(gerada.xml), urlQrCode: gerada.qrCode, dhEmi: emissao, emitidaPorId: autor.userId,
    },
    select: { id: true },
  });
  return nota.id;
}

async function lacunaDoNumeroAbandonado(tx: Tx, nota: Pick<NotaFiscal, "numero" | "serie" | "ambiente" | "modelo">, autor: Autor) {
  const chave = { modelo: nota.modelo, serie: nota.serie, ambiente: nota.ambiente, numero: nota.numero };
  const ja = await tx.fiscalLacuna.findUnique({ where: { modelo_serie_ambiente_numero: chave }, select: { id: true } });
  if (ja) return;
  await tx.fiscalLacuna.create({
    data: { ...chave, motivo: "RESERVADO_NAO_USADO", observacao: "Nota recusada não reemitida: a série ou o ambiente do emitente mudou.", registradaPorId: autor.userId },
  });
}

// ── Passos 2 e 3: enviar e gravar o resultado ───────────────────────────────
export const comprimir = (texto: string) => gzipSync(Buffer.from(texto, "utf8"));
export const xmlDe = (gz: Uint8Array) => gunzipSync(gz).toString("utf8");

export async function eventoDaNota(db: Tx | typeof prisma, notaId: string, tipo: NotaEventoTipo, dados: { cStat?: number; xMotivo?: string; protocolo?: string; xml?: string; autorId?: string | null }) {
  await db.notaFiscalEvento.create({
    data: { notaId, tipo, cStat: dados.cStat ?? null, xMotivo: dados.xMotivo ?? null, protocolo: dados.protocolo ?? null, xmlGz: dados.xml ? comprimir(dados.xml) : null, autorId: dados.autorId ?? null },
  });
}

export async function gravarAutorizacao(nota: NotaFiscal, retorno: Protocolo & { cStat: number; xMotivo: string }, autor: Autor, antes?: (tx: Tx) => Promise<void>) {
  await prisma.$transaction(async (tx) => {
    if (antes) await antes(tx);
    const proc = montarProcNfe(xmlDe(nota.xmlAssinadoGz), retorno.protNFe);
    await tx.notaFiscal.update({
      where: { id: nota.id },
      data: {
        estado: "AUTORIZADA", cStat: retorno.cStat, xMotivo: retorno.xMotivo, protocolo: retorno.protocolo, autorizadaEm: retorno.recebidaEm,
        prazoCancelamentoAte: new Date(retorno.recebidaEm.getTime() + PRAZO_CANCELAMENTO_MS), xmlAutorizadoGz: comprimir(proc),
      },
    });
    await concluirConta(tx, nota, autor);
  });
}

type NotaParaConcluir = Pick<NotaFiscal, "id" | "pedidoId" | "parteId" | "numero" | "serie" | "chave">;

const eventoDaConclusao = (notaId: string, emContingencia: boolean) => (emContingencia
  ? { chave: `nota:${notaId}:contingencia`, tipo: "NOTA_CONTINGENCIA" as const }
  : { chave: `nota:${notaId}:autorizada`, tipo: "NOTA_AUTORIZADA" as const });

/** Parte paga só conclui quando a nota dela é autorizada; a última parte fecha a conta. Idempotente. */
async function concluirParte(tx: Tx, nota: NotaParaConcluir & { parteId: string }, autor: Autor, emContingencia: boolean) {
  const parte = await tx.pdvParte.findUnique({ where: { id: nota.parteId }, select: { status: true, ordem: true, total: true } });
  if (!parte || parte.status !== "AGUARDANDO_NOTA") return;
  const pedido = await tx.pdvPedido.findUniqueOrThrow({ where: { id: nota.pedidoId }, select: { comandaId: true, turnoId: true } });
  await tx.pdvParte.update({ where: { id: nota.parteId }, data: { status: "CONCLUIDA", concluidaEm: new Date() } });
  await registrarEvento(tx, autor, {
    ...eventoDaConclusao(nota.id, emContingencia), turnoId: pedido.turnoId, pedidoId: nota.pedidoId, comandaId: pedido.comandaId,
    depois: { parte: parte.ordem, serie: nota.serie, numero: nota.numero, chave: nota.chave, total: parte.total.toFixed(2), contingencia: emContingencia },
  });
  await concluirDivisaoSeCompleta(tx, nota.pedidoId, autor);
}

/** A conta paga só fecha quando a nota é autorizada ou emitida em contingência. Idempotente: conta já fechada fica como está. */
async function concluirConta(tx: Tx, nota: NotaParaConcluir, autor: Autor, emContingencia = false) {
  await tx.$queryRaw`SELECT "id" FROM "PdvPedido" WHERE "id" = ${nota.pedidoId} FOR UPDATE`;
  if (nota.parteId) return concluirParte(tx, { ...nota, parteId: nota.parteId }, autor, emContingencia);
  const pedido = await tx.pdvPedido.findUnique({ where: { id: nota.pedidoId }, select: { status: true, comandaId: true, turnoId: true, total: true } });
  if (!pedido || pedido.status !== "AGUARDANDO_NOTA") return;
  await tx.pdvPedido.update({ where: { id: nota.pedidoId }, data: { status: "FECHADO", documentoTipo: "NFCE", fechadoEm: new Date(), fechadoPorId: autor.userId } });
  await tx.pdvComanda.update({ where: { id: pedido.comandaId }, data: { status: "FECHADA" } });
  await registrarEvento(tx, autor, {
    ...eventoDaConclusao(nota.id, emContingencia), turnoId: pedido.turnoId, pedidoId: nota.pedidoId, comandaId: pedido.comandaId,
    depois: { serie: nota.serie, numero: nota.numero, chave: nota.chave, total: pedido.total.toFixed(2), contingencia: emContingencia },
  });
  await registrarNaTrilha(tx, autor, {
    acao: "PDV_CONTA_FECHADA", entidade: "PdvPedido", entidadeId: nota.pedidoId,
    depois: { nfce: { serie: nota.serie, numero: nota.numero, chave: nota.chave, contingencia: emContingencia }, total: pedido.total.toFixed(2) },
  });
}

export async function gravarRecusa(nota: NotaFiscal, retorno: { cStat: number; xMotivo: string; resposta: string }, denegada: Protocolo | null, autor: Autor) {
  await prisma.$transaction(async (tx) => {
    await tx.notaFiscal.update({
      where: { id: nota.id },
      data: { estado: denegada ? "DENEGADA" : "REJEITADA", cStat: retorno.cStat, xMotivo: retorno.xMotivo, protocolo: denegada?.protocolo ?? null },
    });
    if (denegada) {
      await tx.fiscalLacuna.create({
        data: { modelo: nota.modelo, serie: nota.serie, ambiente: nota.ambiente, numero: nota.numero, motivo: "DENEGADA", observacao: `${retorno.cStat} ${retorno.xMotivo}`.slice(0, 500), registradaPorId: autor.userId },
      });
    }
    const pedido = await tx.pdvPedido.findUnique({ where: { id: nota.pedidoId }, select: { turnoId: true, comandaId: true } });
    const parte = nota.parteId ? await tx.pdvParte.findUnique({ where: { id: nota.parteId }, select: { ordem: true } }) : null;
    await registrarEvento(tx, autor, {
      chave: `nota:${nota.id}:recusada`, tipo: "NOTA_REJEITADA", turnoId: pedido?.turnoId, pedidoId: nota.pedidoId, comandaId: pedido?.comandaId,
      depois: { ...(parte ? { parte: parte.ordem } : {}), serie: nota.serie, numero: nota.numero, cStat: retorno.cStat, motivo: retorno.xMotivo, denegada: Boolean(denegada) },
    });
  });
}

async function aplicarAutorizacao(nota: NotaFiscal, r: RetornoDaAutorizacao, autor: Autor): Promise<SituacaoDaNota> {
  await eventoDaNota(prisma, nota.id, "RETORNO", { cStat: r.cStat, xMotivo: r.xMotivo, xml: r.resposta, autorId: autor.userId, protocolo: "protocolo" in r ? r.protocolo : undefined });
  if (r.situacao === "AUTORIZADA") {
    await gravarAutorizacao(nota, r, autor);
    return "AUTORIZADA";
  }
  await gravarRecusa(nota, r, r.situacao === "DENEGADA" ? r : null, autor);
  return r.situacao;
}

/** Marca a nota como tocada agora: a rotina de recuperação mede a espera a partir daqui. */
export const adiar = (notaId: string) => prisma.notaFiscal.update({ where: { id: notaId }, data: { updatedAt: new Date() } });

/**
 * Consulta pela chave e decide: autorizada/denegada gravam; "não consta" reenvia (se recente) ou descarta.
 * Sem resposta nem da consulta: com `podeContingencia` (alguém espera no caixa), a conta fecha em contingência.
 */
async function verificar(nota: NotaFiscal, autor: Autor, podeReenviar: boolean, podeContingencia = false): Promise<SituacaoDaNota> {
  const emitente = await emitenteParaEmitir(prisma);
  const { credencial } = await credenciais(prisma, emitente, false);
  let r;
  try {
    r = await consultarNfce(nota.chave, nota.ambiente, credencial, transporteDoAmbiente(nota.ambiente));
  } catch (erro) {
    if (!(erro instanceof FalhaDeComunicacao)) throw erro;
    await eventoDaNota(prisma, nota.id, "ERRO_COMUNICACAO", { xMotivo: `consulta: ${erro.message}`, autorId: autor.userId });
    if (podeContingencia) return entrarEmContingencia(nota, autor);
    await adiar(nota.id);
    return "PENDENTE";
  }
  await eventoDaNota(prisma, nota.id, "CONSULTA", { cStat: r.cStat, xMotivo: r.xMotivo, xml: r.resposta, autorId: autor.userId, protocolo: "protocolo" in r ? r.protocolo : undefined });
  if (r.situacao === "AUTORIZADA") {
    await gravarAutorizacao(nota, r, autor);
    return "AUTORIZADA";
  }
  if (r.situacao === "DENEGADA") {
    await gravarRecusa(nota, r, r, autor);
    return "DENEGADA";
  }
  if (r.situacao === "CANCELADA") {
    // Cancelada fora deste PDV: a nota não vale para a conta; o "Reenviar" emite outra com número novo.
    await prisma.notaFiscal.update({ where: { id: nota.id }, data: { estado: "CANCELADA", cStat: r.cStat, xMotivo: r.xMotivo, protocolo: r.protocolo } });
    return "PENDENTE";
  }
  if (r.situacao === "NAO_CONSTA") return naoConsta(nota, r, autor, podeReenviar);
  await adiar(nota.id);
  return "PENDENTE";
}

/**
 * Recente: o mesmo XML (mesma chave) pode ir de novo sem risco; logo após uma falha, só espera a próxima rodada.
 * Velha demais para a SEFAZ aceitar: só descarta depois de "não consta" em consultas separadas; aí a nota sai de
 * novo com o mesmo número e outra chave (se a primeira tiver passado, a SEFAZ responde 539 e `transmitir` resolve).
 */
async function naoConsta(nota: NotaFiscal, r: { cStat: number; xMotivo: string }, autor: Autor, podeReenviar: boolean): Promise<SituacaoDaNota> {
  const recente = Date.now() - nota.dhEmi.getTime() <= ATRASO_MAXIMO_MS;
  if (recente) {
    if (podeReenviar) return transmitir(nota, autor, false);
    await adiar(nota.id);
    return "PENDENTE";
  }
  const consultas = await prisma.notaFiscalEvento.count({ where: { notaId: nota.id, tipo: "CONSULTA", cStat: r.cStat } });
  if (consultas < CONSULTAS_ANTES_DE_DESCARTAR) {
    await adiar(nota.id);
    return "PENDENTE";
  }
  await prisma.$transaction(async (tx) => {
    await tx.notaFiscal.update({ where: { id: nota.id }, data: { estado: "DESCARTADA", cStat: r.cStat, xMotivo: r.xMotivo } });
    await eventoDaNota(tx, nota.id, "CONSULTA", { cStat: r.cStat, xMotivo: `descartada após ${consultas} consultas sem registro na SEFAZ`, autorId: autor.userId });
  });
  return "PENDENTE";
}

/**
 * 539: o número já está autorizado com outra chave. Se essa chave é de uma nota anterior desta mesma conta
 * (descartada sem a SEFAZ ter refletido a autorização), a consulta confirma e ela passa a ser a nota da conta.
 */
async function resolverOutraChave(nota: NotaFiscal, r: { cStat: number; xMotivo: string; resposta: string }, autor: Autor): Promise<SituacaoDaNota> {
  await eventoDaNota(prisma, nota.id, "RETORNO", { cStat: r.cStat, xMotivo: r.xMotivo, xml: r.resposta, autorId: autor.userId });
  const outraChave = r.xMotivo.match(/\d{44}/)?.[0];
  const outra = outraChave ? await prisma.notaFiscal.findUnique({ where: { chave: outraChave } }) : null;
  if (!outra || outra.pedidoId !== nota.pedidoId || outra.parteId !== nota.parteId || outra.id === nota.id) {
    await gravarRecusa(nota, r, null, autor);
    return "REJEITADA";
  }
  const emitente = await emitenteParaEmitir(prisma);
  const { credencial } = await credenciais(prisma, emitente, false);
  let c;
  try {
    c = await consultarNfce(outra.chave, outra.ambiente, credencial, transporteDoAmbiente(outra.ambiente));
  } catch (erro) {
    if (!(erro instanceof FalhaDeComunicacao)) throw erro;
    await eventoDaNota(prisma, outra.id, "ERRO_COMUNICACAO", { xMotivo: `consulta (539): ${erro.message}`, autorId: autor.userId });
    await adiar(nota.id);
    return "PENDENTE";
  }
  await eventoDaNota(prisma, outra.id, "CONSULTA", { cStat: c.cStat, xMotivo: c.xMotivo, xml: c.resposta, autorId: autor.userId, protocolo: "protocolo" in c ? c.protocolo : undefined });
  if (c.situacao !== "AUTORIZADA") {
    await gravarRecusa(nota, r, null, autor);
    return "REJEITADA";
  }
  // A nota nova sai de cena antes: uma só nota viva por conta e por número.
  await gravarAutorizacao(outra, c, autor, async (tx) => {
    await tx.notaFiscal.update({ where: { id: nota.id }, data: { estado: "DESCARTADA", cStat: r.cStat, xMotivo: r.xMotivo.slice(0, 500) } });
  });
  return "AUTORIZADA";
}

async function transmitir(nota: NotaFiscal, autor: Autor, consultarSeFalhar = true, podeContingencia = false): Promise<SituacaoDaNota> {
  const emitente = await emitenteParaEmitir(prisma);
  const { credencial } = await credenciais(prisma, emitente, false);
  const enviada = await prisma.notaFiscal.update({ where: { id: nota.id }, data: { tentativas: { increment: 1 } } });
  await eventoDaNota(prisma, nota.id, "ENVIO", { autorId: autor.userId });
  let r: RetornoDaAutorizacao;
  try {
    r = await autorizarNfce(xmlDe(nota.xmlAssinadoGz), nota.numero, nota.ambiente, credencial, transporteDoAmbiente(nota.ambiente));
  } catch (erro) {
    if (!(erro instanceof FalhaDeComunicacao)) throw erro;
    await eventoDaNota(prisma, nota.id, "ERRO_COMUNICACAO", { xMotivo: erro.message, autorId: autor.userId });
    return consultarSeFalhar ? verificar(enviada, autor, false, podeContingencia) : "PENDENTE";
  }
  if (r.situacao === "REJEITADA" && r.cStat === DUPLICIDADE) {
    await eventoDaNota(prisma, nota.id, "RETORNO", { cStat: r.cStat, xMotivo: r.xMotivo, xml: r.resposta, autorId: autor.userId });
    return verificar(enviada, autor, false);
  }
  if (r.situacao === "REJEITADA" && r.cStat === DUPLICIDADE_OUTRA_CHAVE) return resolverOutraChave(enviada, r, autor);
  return aplicarAutorizacao(enviada, r, autor);
}

// ── Entradas ────────────────────────────────────────────────────────────────
/** A nota viva da conta (sem divisão: parteId nulo) ou da parte. */
const notaViva = (db: Tx | typeof prisma, pedidoId: string, parteId: string | null = null) =>
  db.notaFiscal.findFirst({ where: { pedidoId, parteId, estado: { in: ["ENVIADA", "AUTORIZADA", "CONTINGENCIA_PENDENTE"] } } });

/** Depois do fechamento (da conta ou da parte): envia a nota preparada. Erro de comunicação não vira erro da tela: fica aguardando. */
export async function enviarNotaDaConta(pedidoId: string, autor: Autor, parteId: string | null = null, podeContingencia = true): Promise<SituacaoDaNota> {
  return umaPorConta(parteId ?? pedidoId, async () => {
    const viva = await notaViva(prisma, pedidoId, parteId);
    if (!viva) return "PENDENTE";
    if (viva.estado === "AUTORIZADA") {
      await prisma.$transaction((tx) => concluirConta(tx, viva, autor));
      return "AUTORIZADA";
    }
    if (viva.estado === "CONTINGENCIA_PENDENTE") return "CONTINGENCIA";
    if (viva.estado !== "ENVIADA") return "PENDENTE";
    // SEFAZ fora há pouco: nem tenta (cada tentativa espera o timeout); a nota nunca transmitida sai em contingência com o mesmo número.
    if (podeContingencia && viva.tentativas === 0 && await contingenciaAtiva()) return entrarEmContingencia(viva, autor);
    return viva.tentativas === 0 ? transmitir(viva, autor, true, podeContingencia) : verificar(viva, autor, true, podeContingencia);
  });
}

/** A contingência em curso: a última entrada há menos de 10 min, sem a SEFAZ ter respondido nada depois dela. */
export async function contingenciaAtiva(agora = Date.now()): Promise<Contingencia | null> {
  const ultima = await prisma.notaFiscal.findFirst({
    where: { tipoEmissao: "CONTINGENCIA_OFFLINE", createdAt: { gte: new Date(agora - JANELA_DA_CONTINGENCIA_MS) } },
    orderBy: { createdAt: "desc" }, select: { createdAt: true, dhCont: true, xJust: true },
  });
  if (!ultima?.dhCont) return null;
  // Uma resposta de verdade da SEFAZ (autorização, recusa ou consulta) encerra a contingência: a próxima conta tenta o normal.
  // Recusa passageira (656, 999) não conta: a SEFAZ ainda não está atendendo.
  const voltou = await prisma.notaFiscalEvento.count({
    where: { em: { gte: ultima.createdAt }, tipo: { in: ["RETORNO", "CONSULTA"] }, cStat: { not: null, notIn: [...RECUSA_PASSAGEIRA] } },
  });
  return voltou > 0 ? null : { inicio: ultima.dhCont, justificativa: ultima.xJust ?? JUSTIFICATIVA_DA_CONTINGENCIA };
}

/**
 * A SEFAZ não responde nem à consulta: a conta fecha com uma nota em contingência offline (tpEmis 9), impressa com o aviso.
 * Nunca transmitida, a tentativa sai de cena com o mesmo número (DESCARTADA); transmitida, fica SUBSTITUIDA e a
 * contingência leva o PRÓXIMO número (Ajuste SINIEF 19/16, cl. 11ª, §2º). Chamada dentro de `umaPorConta`.
 */
async function entrarEmContingencia(tentativa: NotaFiscal, autor: Autor): Promise<SituacaoDaNota> {
  const emCurso = await contingenciaAtiva();
  const inicio = emCurso?.inicio ?? new Date();
  const justificativa = emCurso?.justificativa ?? JUSTIFICATIVA_DA_CONTINGENCIA;
  await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT "id" FROM "PdvPedido" WHERE "id" = ${tentativa.pedidoId} FOR UPDATE`;
    const atual = await tx.notaFiscal.findUniqueOrThrow({ where: { id: tentativa.id } });
    if (atual.estado !== "ENVIADA") return;
    const transmitida = atual.tentativas > 0;
    await tx.notaFiscal.update({
      where: { id: atual.id },
      data: transmitida
        ? { estado: "SUBSTITUIDA", xMotivo: "Sem resposta da SEFAZ; a venda saiu em contingência com outro número." }
        : { estado: "DESCARTADA", xMotivo: "Não transmitida: SEFAZ fora; refeita em contingência com o mesmo número." },
    });
    const novaId = await prepararNota(tx, atual.pedidoId, autor, atual, atual.parteId, { inicio, justificativa, reusarNumero: !transmitida });
    const nova = await tx.notaFiscal.findUniqueOrThrow({ where: { id: novaId } });
    await eventoDaNota(tx, nova.id, "ENTRADA_CONTINGENCIA", { xMotivo: `substitui a nota ${atual.numero} (${transmitida ? "transmitida sem resposta" : "não transmitida"})`, autorId: autor.userId });
    await concluirConta(tx, nova, autor, true);
  }, { timeout: 20_000 });
  return "CONTINGENCIA";
}

/**
 * "Reenviar" da conta que espera nota: primeiro resolve a nota viva (consulta); sem nota viva, gera outra
 * (mesmo número se a anterior foi rejeitada ou descartada) com o cadastro fiscal atual e envia.
 */
export async function reenviarNotaDaConta(pedidoId: string, autor: Autor, parteId: string | null = null, podeContingencia = true): Promise<SituacaoDaNota> {
  const primeira = await enviarNotaDaConta(pedidoId, autor, parteId, podeContingencia);
  if (primeira === "AUTORIZADA" || primeira === "CONTINGENCIA") return primeira;
  return umaPorConta(parteId ?? pedidoId, async () => {
    const situacao = await situacaoParaReenviar(pedidoId, parteId);
    if (situacao) return situacao;
    if (await notaViva(prisma, pedidoId, parteId)) return "PENDENTE";
    const ultima = await prisma.notaFiscal.findFirst({ where: { pedidoId, parteId }, orderBy: { createdAt: "desc" } });
    if (ultima?.estado === "DENEGADA") throw conflito("A SEFAZ denegou o uso desta nota. Fale com o contador antes de emitir de novo.");
    const reaproveitar = ultima && (ultima.estado === "REJEITADA" || ultima.estado === "DESCARTADA") ? ultima : undefined;
    const notaId = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT "id" FROM "PdvPedido" WHERE "id" = ${pedidoId} FOR UPDATE`;
      if (await notaViva(tx, pedidoId, parteId)) return null;
      return prepararNota(tx, pedidoId, autor, reaproveitar, parteId);
    });
    if (!notaId) return "PENDENTE";
    const nova = await prisma.notaFiscal.findUniqueOrThrow({ where: { id: notaId } });
    return transmitir(nova, autor, true, podeContingencia);
  });
}

/** Conta (ou parte) que não espera nota: já concluída responde AUTORIZADA; outra situação é erro. Espera: null. */
async function situacaoParaReenviar(pedidoId: string, parteId: string | null): Promise<SituacaoDaNota | null> {
  if (parteId) {
    const parte = await prisma.pdvParte.findUnique({ where: { id: parteId }, select: { status: true, pedidoId: true } });
    if (!parte || parte.pedidoId !== pedidoId) throw naoEncontrado("Parte da conta");
    if (parte.status === "CONCLUIDA") return "AUTORIZADA";
    if (parte.status !== "AGUARDANDO_NOTA") throw conflito("Esta parte não está aguardando nota.");
    return null;
  }
  const pedido = await prisma.pdvPedido.findUnique({ where: { id: pedidoId }, select: { status: true } });
  if (!pedido) throw naoEncontrado("Pedido");
  if (pedido.status === "FECHADO") return "AUTORIZADA";
  if (pedido.status === "DIVIDIDA") throw conflito("Esta conta está dividida: reenvie a nota de cada parte.");
  if (pedido.status !== "AGUARDANDO_NOTA") throw conflito("Esta conta não está aguardando nota.");
  return null;
}

/** Espera desde a última tentativa: cresce com a idade da nota (¼ dela), entre o mínimo e 30 minutos. */
export function esperaDaRecuperacao(nota: Pick<NotaFiscal, "createdAt">, agora: number, idadeMinimaMs: number): number {
  return Math.min(Math.max(idadeMinimaMs, (agora - nota.createdAt.getTime()) / 4), ESPERA_MAXIMA_RECUPERACAO_MS);
}

async function recuperarUma(nota: NotaFiscal) {
  const autor: Autor = { userId: nota.emitidaPorId, ipAddress: null, userAgent: "recuperacao-nfce" };
  try {
    const situacao = await umaPorConta(nota.parteId ?? nota.pedidoId, async () => {
      const atual = await prisma.notaFiscal.findUnique({ where: { id: nota.id } });
      if (!atual || atual.estado !== "ENVIADA") return null;
      return atual.tentativas === 0 ? transmitir(atual, autor) : verificar(atual, autor, true);
    });
    // Descartada ou cancelada fora: a conta foi paga, então a nota sai de novo.
    if (situacao !== "PENDENTE") return;
    const depois = await prisma.notaFiscal.findUnique({ where: { id: nota.id }, select: { estado: true } });
    // Sem contingência aqui: em segundo plano ninguém imprime o cupom com o aviso (plano §7.3); a nota espera a SEFAZ.
    if (depois?.estado === "DESCARTADA" || depois?.estado === "CANCELADA") await reenviarNotaDaConta(nota.pedidoId, autor, nota.parteId, false);
  } finally {
    // Fora de requisição não há o middleware que copia a trilha para o AuditLog do ERP.
    void copiarTrilhaParaErp();
  }
}

/** Rotina em segundo plano: notas ENVIADA sem resultado (servidor caiu, resposta perdida) são consultadas. Uma nota com erro não para as outras. */
export async function recuperarNotasPendentes(opcoes: { idadeMinimaMs?: number; agora?: number } = {}): Promise<number> {
  const idadeMinimaMs = opcoes.idadeMinimaMs ?? 60_000;
  const agora = opcoes.agora ?? Date.now();
  const candidatas = await prisma.notaFiscal.findMany({
    where: { estado: "ENVIADA", updatedAt: { lte: new Date(agora - idadeMinimaMs) } }, take: 100, orderBy: { updatedAt: "asc" },
  });
  const vencidas = candidatas.filter((n) => agora - n.updatedAt.getTime() >= esperaDaRecuperacao(n, agora, idadeMinimaMs)).slice(0, 20);
  for (const nota of vencidas) {
    try {
      await recuperarUma(nota);
    } catch (erro) {
      console.error(`[nfce] recuperação da nota ${nota.id} falhou:`, erro instanceof Error ? erro.message : erro);
    }
  }
  return vencidas.length;
}

let relogio: NodeJS.Timeout | null = null;
export function iniciarRecuperacaoDeNotas(intervaloMs = 60_000) {
  if (relogio) return;
  relogio = setInterval(() => {
    recuperarNotasPendentes().catch((erro) => console.error("[nfce] recuperação de notas pendentes falhou:", erro instanceof Error ? erro.message : erro));
    // Cancelamento registrado na SEFAZ e não gravado (queda no meio): import dinâmico porque o cancelamento usa este módulo.
    import("./cancelamento.service.js")
      .then((m) => m.reconciliarCancelamentos())
      .catch((erro) => console.error("[nfce] reconciliação de cancelamentos falhou:", erro instanceof Error ? erro.message : erro));
    // Contingências a transmitir e tentativas substituídas a resolver (mesmo motivo do import dinâmico).
    import("./contingencia.service.js")
      .then((m) => m.cuidarDasContingencias())
      .catch((erro) => console.error("[nfce] transmissão das contingências falhou:", erro instanceof Error ? erro.message : erro));
  }, intervaloMs);
  relogio.unref();
}

/**
 * Liga ou desliga a NFC-e no fechamento. Para ligar, confere já o que a primeira nota pediria (emitente, certificado
 * válido, CSC do ambiente, chave mestra): melhor recusar aqui do que travar a primeira conta do salão.
 */
export async function ligarEmissao(ligar: boolean, autor: Autor) {
  const antes = await prisma.pdvConfiguracao.findUnique({ where: { id: "unica" }, select: { emitirNfce: true } });
  if (!antes) throw naoEncontrado("Configuração");
  if (ligar) {
    const emitente = await emitenteParaEmitir(prisma);
    await credenciais(prisma, emitente, true);
  }
  if (antes.emitirNfce === ligar) return { emitirNfce: ligar };
  await prisma.$transaction(async (tx) => {
    await tx.pdvConfiguracao.update({ where: { id: "unica" }, data: { emitirNfce: ligar } });
    await registrarNaTrilha(tx, autor, {
      acao: ligar ? "PDV_NFCE_LIGADA" : "PDV_NFCE_DESLIGADA", entidade: "PdvConfiguracao", entidadeId: "unica",
      antes: { emitirNfce: antes.emitirNfce }, depois: { emitirNfce: ligar },
    });
  });
  return { emitirNfce: ligar };
}
