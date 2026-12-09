// Exportação mensal para o contador (Fase 2 (e), plano §9 e D-F2-9): um zip com o XML de cada NFC-e autorizada no mês
// (a cancelada leva também o XML do cancelamento), a planilha de todas as notas do mês, a das lacunas e a das ocorrências. O XML traz o CPF/CNPJ inteiro: a rota exige
// pdv-fiscal aprovar e cada exportação fica na trilha.
import { gunzipSync } from "node:zlib";

import type { NotaEstado } from "@prisma/client";

import { prisma } from "../../../config/database.js";
import type { Autor } from "../../pdv/pdv.erros.js";
import { registrarNaTrilha } from "../../pdv/trilha.service.js";
import { deflateDoGzip, montarZip, type ArquivoDoZip } from "../zip.js";

/** Notas lidas por vez com o XML. O XML entra no zip ainda comprimido (o gzip do banco já é deflate): sem descomprimir. */
const LOTE_DE_XML = 200;
/** Brasília não tem horário de verão desde 2019: o mês começa às 00:00 de -03:00. */
const FUSO = "-03:00";

const SITUACAO: Record<NotaEstado, string> = {
  ENVIADA: "Aguardando a SEFAZ",
  AUTORIZADA: "Autorizada",
  REJEITADA: "Recusada (aguardando reenvio)",
  DENEGADA: "Denegada",
  DESCARTADA: "Descartada (não chegou à SEFAZ; refeita com o mesmo número)",
  CONTINGENCIA_PENDENTE: "Em contingência (a transmitir)",
  CANCELADA: "Cancelada",
  SUBSTITUIDA: "Substituída por contingência",
};

const TIPO_DA_OCORRENCIA = {
  CANCELAMENTO_FORA_DO_PRAZO: "Pedido de cancelamento que o PDV não atendeu: prazo de 30 minutos ou turno encerrado (não cancelada)",
  CANCELAMENTO_COM_CAIXA_ENTREGUE: "Cancelada com o caixa ou o turno já encerrado (conferir o motivo)",
  CANCELAMENTO_NAO_CONFIRMADO: "SEFAZ respondeu que cancelou, mas a consulta não confirmou (conferir no portal)",
  ORIGINAL_AUTORIZADA_NA_CONTINGENCIA: "Tentativa autorizada e venda também em contingência (cancelar por substituição, 110112)",
  CONTINGENCIA_RECUSADA: "Nota em contingência recusada pela SEFAZ",
} as const;

const MOTIVO_DA_LACUNA = {
  DENEGADA: "Uso denegado",
  RESERVADO_NAO_USADO: "Número reservado e não usado",
  FALHA_ANTES_DO_ENVIO: "Falha antes do envio",
  ABANDONADA_COM_MOTIVO: "Abandonado com motivo",
} as const;

/** O mês em Brasília, como intervalo [início, fim). */
export function intervaloDoMes(mes: string): { inicio: Date; fim: Date } {
  const [ano, m] = mes.split("-").map(Number);
  const seguinte = m === 12 ? `${ano + 1}-01` : `${ano}-${String(m + 1).padStart(2, "0")}`;
  return { inicio: new Date(`${mes}-01T00:00:00${FUSO}`), fim: new Date(`${seguinte}-01T00:00:00${FUSO}`) };
}

/** "07/12/2026 23:00:44": sem a vírgula do toLocaleString, para o Excel ler como data e hora. */
const dataHora = (d: Date | null) => (d ? d.toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo" }).replace(", ", " ") : "");
const valorBr = (v: { toFixed: (n: number) => string }) => v.toFixed(2).replace(".", ",");

/** Número longo gerado pelo sistema (chave de acesso, protocolo): o Excel cortaria em 15 dígitos e mostraria 3,5E+43. */
type Digitos = { digitos: string };
/** Só dígitos viram ="…" (texto exato no Excel); qualquer outra coisa é erro de programa, não dado a escapar. */
export function digitos(valor: string | null): Digitos {
  if (valor !== null && !/^\d+$/.test(valor)) throw new Error("Campo de dígitos com outro caractere.");
  return { digitos: valor ?? "" };
}

/**
 * Célula da planilha (separador ";", como o Excel em português abre). Texto que começa com = + - @ vira texto
 * (sem fórmula), e aspas, ";" e quebras ficam entre aspas.
 */
export function celula(valor: string | number | Digitos): string {
  if (typeof valor === "object") return valor.digitos ? `"=""${valor.digitos}"""` : "";
  let texto = String(valor);
  if (/^[=+\-@\t\r]/.test(texto)) texto = `'${texto}`;
  return /[";\r\n]/.test(texto) ? `"${texto.replace(/"/g, '""')}"` : texto;
}

/** BOM para o Excel reconhecer UTF-8 (acentos) e CRLF entre linhas. */
const planilha = (linhas: Array<Array<string | number | Digitos>>) => Buffer.from(`﻿${linhas.map((l) => l.map(celula).join(";")).join("\r\n")}\r\n`, "utf8");

export const pastaDoAmbiente = (ambiente: string) => (ambiente === "PRODUCAO" ? "producao" : "homologacao-sem-valor-fiscal");
const nomeDoAmbiente = (ambiente: string) => (ambiente === "PRODUCAO" ? "Produção" : "Homologação (sem valor fiscal)");

/** Arquivo do zip a partir do gzip do banco: o deflate entra como está; gzip de outro formato é descomprimido. */
function doGzip(nome: string, gz: Buffer | Uint8Array, data: Date): ArquivoDoZip {
  const buffer = Buffer.from(gz);
  const comprimido = deflateDoGzip(buffer);
  return comprimido ? { nome, comprimido, data } : { nome, dados: gunzipSync(buffer), data };
}

type OcorrenciaDoZip = { tipo: string; nota: { chave: string; estado: string; substituiNotaId: string | null } };

/**
 * Contingência recusada em que a tentativa anterior acabou autorizada: a ocorrência fica (é histórico), mas o contador
 * precisa saber que a venda tem nota válida. Chave da contingência → número da nota que vale.
 */
async function recusasResolvidas(ocorrencias: OcorrenciaDoZip[]): Promise<Map<string, number>> {
  const recusas = ocorrencias.filter((o) => o.tipo === "CONTINGENCIA_RECUSADA" && (o.nota.estado === "REJEITADA" || o.nota.estado === "DENEGADA") && o.nota.substituiNotaId);
  if (!recusas.length) return new Map();
  const originais = await prisma.notaFiscal.findMany({
    where: { id: { in: recusas.map((o) => o.nota.substituiNotaId as string) }, OR: [{ estado: "AUTORIZADA" }, { estado: "CANCELADA", canceladaEm: { not: null } }] },
    select: { id: true, numero: true },
  });
  const numeroDa = new Map(originais.map((n) => [n.id, n.numero]));
  return new Map(recusas.flatMap((o) => {
    const numero = numeroDa.get(o.nota.substituiNotaId as string);
    return numero === undefined ? [] : [[o.nota.chave, numero] as const];
  }));
}

export async function exportarMes(mes: string, autor: Autor): Promise<{ nome: string; zip: Buffer; autorizadas: number }> {
  const { inicio, fim } = intervaloDoMes(mes);
  const agora = new Date();
  const [notas, lacunas, ocorrencias] = await Promise.all([
    prisma.notaFiscal.findMany({
      where: { dhEmi: { gte: inicio, lt: fim } },
      orderBy: [{ ambiente: "desc" }, { serie: "asc" }, { numero: "asc" }, { createdAt: "asc" }],
      select: {
        id: true, serie: true, numero: true, ambiente: true, chave: true, estado: true, valor: true,
        dhEmi: true, autorizadaEm: true, protocolo: true, cStat: true, xMotivo: true,
        canceladaEm: true, protocoloCancelamento: true, xJust: true,
      },
    }),
    prisma.fiscalLacuna.findMany({
      where: { registradaEm: { gte: inicio, lt: fim } },
      orderBy: [{ ambiente: "desc" }, { serie: "asc" }, { numero: "asc" }],
      select: { serie: true, numero: true, ambiente: true, motivo: true, observacao: true, registradaEm: true },
    }),
    prisma.fiscalOcorrencia.findMany({
      where: { em: { gte: inicio, lt: fim } },
      orderBy: { em: "asc" },
      select: { tipo: true, motivo: true, em: true, nota: { select: { serie: true, numero: true, ambiente: true, chave: true, estado: true, substituiNotaId: true } } },
    }),
  ]);

  const resolvidas = await recusasResolvidas(ocorrencias);

  const arquivos: ArquivoDoZip[] = [];
  // Só a autorizada (ou a autorizada que o PDV cancelou) tem o XML que vale para o contador (nfeProc: a nota mais
  // o protocolo da SEFAZ); a cancelada leva também o procEventoNFe do cancelamento. A "cancelada por fora" (a consulta
  // disse que foi cancelada, sem autorização no PDV) não tem XML: fica só na planilha.
  const autorizadas = notas.filter((n) => n.estado === "AUTORIZADA");
  const canceladas = notas.filter((n) => n.estado === "CANCELADA" && n.canceladaEm !== null);
  // Substituída que a SEFAZ autorizou (a resposta não chegou a tempo): vale até o contador cancelar por substituição (110112).
  const substituidasAutorizadas = notas.filter((n) => n.estado === "SUBSTITUIDA" && n.protocolo !== null);
  const comXml = [...autorizadas, ...canceladas, ...substituidasAutorizadas];
  let semXml = 0;
  for (let i = 0; i < comXml.length; i += LOTE_DE_XML) {
    const lote = comXml.slice(i, i + LOTE_DE_XML);
    const xmls = await prisma.notaFiscal.findMany({
      where: { id: { in: lote.map((n) => n.id) } }, select: { id: true, xmlAutorizadoGz: true, xmlCancelamentoGz: true },
    });
    const porId = new Map(xmls.map((x) => [x.id, x]));
    for (const nota of lote) {
      const xml = porId.get(nota.id);
      const pasta = pastaDoAmbiente(nota.ambiente);
      if (!xml?.xmlAutorizadoGz) { semXml += 1; continue; }
      arquivos.push(doGzip(`${pasta}/NFCe-${nota.chave}.xml`, xml.xmlAutorizadoGz, nota.autorizadaEm ?? nota.dhEmi));
      if (nota.estado !== "CANCELADA") continue;
      if (xml.xmlCancelamentoGz) arquivos.push(doGzip(`${pasta}/NFCe-${nota.chave}-cancelamento.xml`, xml.xmlCancelamentoGz, nota.canceladaEm ?? agora));
      else semXml += 1;
    }
  }

  arquivos.push({
    nome: `notas-${mes}.csv`,
    data: agora,
    dados: planilha([
      ["Série", "Número", "Ambiente", "Chave de acesso", "Situação", "Valor (R$)", "Emissão", "Autorização", "Protocolo", "Código SEFAZ", "Motivo",
        "Cancelamento", "Protocolo do cancelamento", "Justificativa do cancelamento"],
      ...notas.map((n) => [
        n.serie, n.numero, nomeDoAmbiente(n.ambiente), digitos(n.chave),
        n.estado === "SUBSTITUIDA" && n.protocolo ? "Autorizada e substituída por contingência: cancelar por substituição (110112)" : SITUACAO[n.estado],
        valorBr(n.valor), dataHora(n.dhEmi), dataHora(n.autorizadaEm), digitos(n.protocolo), n.cStat ?? "",
        n.estado === "AUTORIZADA" || n.estado === "CANCELADA" ? "" : n.xMotivo ?? "",
        dataHora(n.canceladaEm), digitos(n.protocoloCancelamento), n.estado === "CANCELADA" ? n.xJust ?? "" : "",
      ]),
    ]),
  });
  arquivos.push({
    nome: `lacunas-${mes}.csv`,
    data: agora,
    dados: planilha([
      ["Série", "Número", "Ambiente", "Motivo", "Observação", "Registrada em"],
      ...lacunas.map((l) => [
        l.serie, l.numero, nomeDoAmbiente(l.ambiente), MOTIVO_DA_LACUNA[l.motivo], l.observacao ?? "", dataHora(l.registradaEm),
      ]),
    ]),
  });
  arquivos.push({
    nome: `ocorrencias-${mes}.csv`,
    data: agora,
    dados: planilha([
      ["Série", "Número", "Ambiente", "Chave de acesso", "Ocorrência", "Motivo", "Registrada em"],
      ...ocorrencias.map((o) => [
        o.nota.serie, o.nota.numero, nomeDoAmbiente(o.nota.ambiente), digitos(o.nota.chave), TIPO_DA_OCORRENCIA[o.tipo],
        resolvidas.has(o.nota.chave) ? `${o.motivo} Resolvida: a nota nº ${resolvidas.get(o.nota.chave)}, transmitida antes, foi autorizada e vale para a venda.` : o.motivo, dataHora(o.em),
      ]),
    ]),
  });

  const zip = montarZip(arquivos);
  await registrarNaTrilha(prisma, autor, {
    acao: "PDV_NOTAS_EXPORTADAS", entidade: "NotaFiscal", entidadeId: mes,
    depois: { mes, notas: notas.length, autorizadas: autorizadas.length, canceladas: canceladas.length, semXml, lacunas: lacunas.length, ocorrencias: ocorrencias.length, bytes: zip.length },
  });
  return { nome: `nfce-${mes}.zip`, zip, autorizadas: autorizadas.length };
}
