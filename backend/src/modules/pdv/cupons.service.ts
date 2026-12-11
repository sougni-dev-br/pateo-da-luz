// Caixa › Cupons: as NFC-e do dia operacional, uma linha por conta (ou parte da conta dividida), com a reimpressão.
import type { FiscalAmbiente, NotaEstado, Prisma } from "@prisma/client";

import { prisma } from "../../config/database.js";
import { comoTexto, somar } from "../../shared/dinheiro.js";
import { dadosDoDanfe } from "../fiscal/emissao/danfe.service.js";
import { PRAZO_DA_SUBSTITUICAO_MS, transmitirContingenciaAgora } from "../fiscal/emissao/contingencia.service.js";
import { reenviarNotaDaConta, xmlDe } from "../fiscal/emissao/emissao.service.js";
import { conflito, naoEncontrado, type Autor } from "./pdv.erros.js";
import { registrarNaTrilha } from "./trilha.service.js";
import { cancelamentosDaContaInteira, ficouPagamentoSemEstorno } from "./refazer.service.js";

/** Teto de segurança: um dia do salão fica bem abaixo disso. */
const LIMITE_DO_DIA = 2000;

const PENDENTES: NotaEstado[] = ["ENVIADA", "CONTINGENCIA_PENDENTE"];
const RECUSADAS: NotaEstado[] = ["REJEITADA", "DENEGADA"];

/** Só os 2 últimos dígitos e o tipo, como no resto do PDV. */
function consumidor(documento: string | null, tipo: "CPF" | "CNPJ" | null) {
  if (!documento) return null;
  return { tipo: tipo ?? (documento.length === 14 ? "CNPJ" : "CPF"), final: documento.slice(-2) };
}

type Linha = Awaited<ReturnType<typeof buscar>>[number];
type Escolha = Pick<Linha, "pedidoId" | "parteId" | "estado" | "canceladaEm"> & { numero?: number };

function buscar(dia: string) {
  return prisma.notaFiscal.findMany({
    // DESCARTADA: a SEFAZ não recebeu e a conta seguiu com outra nota de mesmo número; não é cupom.
    where: { estado: { not: "DESCARTADA" }, pedido: { dataOperacional: new Date(`${dia}T00:00:00Z`) } },
    orderBy: { createdAt: "desc" },
    // Um a mais que o teto: só assim dá para saber que houve corte.
    take: LIMITE_DO_DIA + 1,
    select: {
      id: true, chave: true, numero: true, serie: true, ambiente: true, estado: true, valor: true, dhEmi: true, autorizadaEm: true, cStat: true, xMotivo: true,
      pedidoId: true, parteId: true, createdAt: true, canceladaEm: true, xJust: true, prazoCancelamentoAte: true, prazoTransmissaoAte: true,
      parte: { select: { ordem: true, consumidorDocumento: true, consumidorTipo: true } },
      pedido: {
        select: {
          consumidorDocumento: true,
          consumidorTipo: true,
          status: true,
          refeitaPor: { select: { comanda: { select: { numero: true, cartao: true, mesa: { select: { numero: true } } } } } },
          ajustes: { where: { tipo: "CANCELAMENTO_NOTA" }, select: { detalhe: true } },
          turno: { select: { numero: true, status: true } },
          comanda: { select: { numero: true, cartao: true, mesa: { select: { numero: true } } } },
        },
      },
    },
  });
}

/**
 * Um cupom por conta (ou parte): a conta pode ter tido nota recusada e refeita, ou uma tentativa recusada
 * depois da autorizada. Vale a autorizada; depois, a cancelada pelo próprio PDV (a conta foi cancelada junto);
 * sem nenhuma, a mais recente (as notas chegam da mais nova para a mais velha).
 * A cancelada por fora (a SEFAZ diz que foi cancelada, sem cancelamento no PDV) não vale: a conta segue com outra
 * nota, que é a que o caixa precisa ver, ainda que pendente ou recusada.
 * Parte de conta dividida: o cupom cancelado pelo PDV aparece junto com o novo (a parte reabre e emite outra nota).
 */
const pesoNaEscolha = (n: Escolha) => (n.estado === "AUTORIZADA" || n.estado === "CONTINGENCIA_PENDENTE" ? 2 : n.estado === "CANCELADA" && n.canceladaEm ? 1 : 0);
export function cupomPorConta<T extends Escolha>(notas: T[]): T[] {
  const escolhida = new Map<string, T>();
  for (const n of notas) {
    const daConta = `${n.pedidoId}:${n.parteId ?? ""}`;
    const chave = n.parteId && n.estado === "CANCELADA" && n.canceladaEm ? `${daConta}:${n.numero}` : daConta;
    const atual = escolhida.get(chave);
    if (!atual || pesoNaEscolha(n) > pesoNaEscolha(atual)) escolhida.set(chave, n);
  }
  return [...escolhida.values()];
}

export async function cuponsDoDia(dia: string) {
  const todas = await buscar(dia);
  const limiteAtingido = todas.length > LIMITE_DO_DIA;
  const notas = cupomPorConta(todas.slice(0, LIMITE_DO_DIA));
  // A SEFAZ recusou o cancelamento por prazo (501): o relógio dela venceu antes do nosso; a tela já oferece a ocorrência.
  const ids = notas.map((n) => n.id);
  const [recusas, ocorrencias] = await Promise.all([
    prisma.notaFiscalEvento.findMany({ where: { notaId: { in: ids }, tipo: "CANCELAMENTO", cStat: 501 }, select: { notaId: true } }),
    // Pedido de cancelamento já entregue ao contador: a tela marca a linha e não oferece registrar de novo.
    prisma.fiscalOcorrencia.findMany({ where: { notaId: { in: ids }, tipo: { in: ["CANCELAMENTO_FORA_DO_PRAZO", "CANCELAMENTO_NAO_CONFIRMADO", "CONTINGENCIA_RECUSADA"] } }, select: { notaId: true } }),
  ]);
  const recusadasPorPrazo = new Set(recusas.map((e) => e.notaId));
  const comOcorrencia = new Set(ocorrencias.map((o) => o.notaId));
  const cupons = notas
    .map((n) => ({
      id: n.id,
      pedidoId: n.pedidoId,
      chave: n.chave,
      numero: n.numero,
      serie: n.serie,
      homologacao: n.ambiente !== "PRODUCAO",
      estado: n.estado,
      valor: comoTexto(n.valor),
      emitidaEm: n.dhEmi,
      autorizadaEm: n.autorizadaEm,
      motivo: n.estado === "AUTORIZADA" ? null : n.estado === "CANCELADA" && n.canceladaEm ? n.xJust : n.xMotivo,
      // Até quando o PDV cancela esta nota (D-F2-6); a de uma parte, só com o turno da conta aberto.
      cancelavelAte: n.estado === "AUTORIZADA" && !(n.parteId && n.pedido.turno.status !== "ABERTO") && !recusadasPorPrazo.has(n.id) ? n.prazoCancelamentoAte : null,
      ocorrenciaRegistrada: comOcorrencia.has(n.id),
      // Cancelar e refazer: só a conta inteira, com o turno dela aberto e o pagamento estornado.
      podeRefazer: n.estado === "CANCELADA" && Boolean(n.canceladaEm) && !n.parteId && n.pedido.status === "CANCELADO" && !n.pedido.refeitaPor
        && n.pedido.turno.status === "ABERTO" && cancelamentosDaContaInteira(n.pedido.ajustes).length > 0 && !ficouPagamentoSemEstorno(n.pedido.ajustes),
      refeitaEm: n.estado === "CANCELADA" && n.pedido.refeitaPor
        ? { mesa: n.pedido.refeitaPor.comanda.mesa?.numero ?? null, comanda: n.pedido.refeitaPor.comanda.numero, cartao: n.pedido.refeitaPor.comanda.cartao }
        : null,
      // Em contingência: até quando a nota tem de chegar à SEFAZ (a rotina transmite sozinha assim que ela responde).
      transmitirAte: n.estado === "CONTINGENCIA_PENDENTE" ? n.prazoTransmissaoAte : null,
      turno: n.pedido.turno.numero,
      mesa: n.pedido.comanda.mesa?.numero ?? null,
      comanda: n.pedido.comanda.numero,
      cartao: n.pedido.comanda.cartao,
      parte: n.parte?.ordem ?? null,
      consumidor: n.parte
        ? consumidor(n.parte.consumidorDocumento, n.parte.consumidorTipo)
        : consumidor(n.pedido.consumidorDocumento, n.pedido.consumidorTipo),
    }))
    // Cada terminal tem a sua série: ordena por série e, dentro dela, do número mais alto para o mais baixo.
    .sort((a, b) => a.serie - b.serie || b.numero - a.numero);

  const autorizadas = cupons.filter((c) => c.estado === "AUTORIZADA");
  return {
    dia,
    cupons,
    totais: {
      autorizadas: autorizadas.length,
      valorAutorizado: comoTexto(somar("0", ...autorizadas.map((c) => c.valor))),
      pendentes: cupons.filter((c) => PENDENTES.includes(c.estado)).length,
      recusadas: cupons.filter((c) => RECUSADAS.includes(c.estado)).length,
      canceladas: cupons.filter((c) => c.estado === "CANCELADA").length,
    },
    limiteAtingido,
  };
}

/** Reimpressão a partir do Caixa: nota autorizada ou em contingência (sai com o aviso). */
export async function danfeDoCupom(notaId: string) {
  const nota = await prisma.notaFiscal.findUnique({ where: { id: notaId }, select: { pedidoId: true, parteId: true, estado: true } });
  if (!nota) throw naoEncontrado("Cupom");
  if (nota.estado !== "AUTORIZADA" && nota.estado !== "CONTINGENCIA_PENDENTE") throw conflito("Só cupom autorizado ou em contingência pode ser reimpresso.");
  return dadosDoDanfe(nota.pedidoId, nota.parteId);
}

// ── Fase 2 (d): XML para o contador, reenviar pendente e lacunas da numeração ──

const REENVIAVEIS: NotaEstado[] = ["ENVIADA", "REJEITADA", "CONTINGENCIA_PENDENTE"];
/** Teto das listas de lacunas e pendências: o normal é zero; muitas é sinal de problema, não de lista para ler inteira. */
const LIMITE_DA_LISTA = 200;
const DIA_MS = 86_400_000;
const JANELA_DAS_PENDENCIAS_MS = 31 * DIA_MS;

/**
 * XML autorizado (nfeProc) para o contador: só nota que a SEFAZ autorizou. A cancelada (por fora, na consulta) nunca teve
 * o XML de autorização gravado; o XML do cancelamento é da etapa (e).
 * O XML traz o CPF/CNPJ inteiro do consumidor, por isso cada download fica na trilha.
 */
export async function xmlDoCupom(notaId: string, autor: Autor) {
  const nota = await prisma.notaFiscal.findUnique({
    where: { id: notaId },
    select: { chave: true, serie: true, numero: true, ambiente: true, xmlAutorizadoGz: true },
  });
  if (!nota) throw naoEncontrado("Cupom");
  if (!nota.xmlAutorizadoGz) throw conflito("Só nota autorizada pela SEFAZ tem XML para o contador.");
  await registrarNaTrilha(prisma, autor, {
    acao: "PDV_NOTA_XML_BAIXADO", entidade: "NotaFiscal", entidadeId: notaId,
    depois: { serie: nota.serie, numero: nota.numero, ambiente: nota.ambiente, chave: nota.chave },
  });
  return { nome: `NFCe-${nota.chave}.xml`, xml: xmlDe(nota.xmlAutorizadoGz) };
}

/** "Reenviar" a partir do Caixa: o mesmo da tela da conta (consulta a SEFAZ e, se preciso, gera de novo com o mesmo número). */
export async function reenviarCupom(notaId: string, autor: Autor) {
  const nota = await prisma.notaFiscal.findUnique({ where: { id: notaId }, select: { pedidoId: true, parteId: true, estado: true } });
  if (!nota) throw naoEncontrado("Cupom");
  if (!REENVIAVEIS.includes(nota.estado)) throw conflito("Só cupom aguardando a SEFAZ ou recusado pode ser reenviado.");
  if (nota.estado === "CONTINGENCIA_PENDENTE") return { situacao: await transmitirContingenciaAgora(notaId, autor) };
  const situacao = await reenviarNotaDaConta(nota.pedidoId, autor, nota.parteId);
  return { situacao };
}

type NumeroSemNota = { serie: number; ambiente: FiscalAmbiente; numero: number };

/** Números já reservados (abaixo do próximo) sem nota nenhuma e sem lacuna registrada: não deveria haver; se houver, é para o contador. */
export function numerosSemExplicacao(db: Prisma.TransactionClient | typeof prisma = prisma) {
  return db.$queryRaw<NumeroSemNota[]>`
    SELECT n."serie", n."ambiente"::text AS "ambiente", g."numero"::int AS "numero"
    FROM "FiscalNumeracao" n
    CROSS JOIN LATERAL generate_series(1, n."proximoNumero" - 1) AS g("numero")
    WHERE NOT EXISTS (
        SELECT 1 FROM "NotaFiscal" f
        WHERE f."modelo" = n."modelo" AND f."serie" = n."serie" AND f."ambiente" = n."ambiente" AND f."numero" = g."numero")
      AND NOT EXISTS (
        SELECT 1 FROM "FiscalLacuna" l
        WHERE l."modelo" = n."modelo" AND l."serie" = n."serie" AND l."ambiente" = n."ambiente" AND l."numero" = g."numero")
    -- Produção primeiro: é o que o contador informa; homologação é teste.
    ORDER BY n."ambiente" DESC, n."serie", g."numero"
    LIMIT ${LIMITE_DA_LISTA + 1}`;
}

/**
 * Contas (e partes da conta dividida) que ainda esperam a nota, por dia operacional, qualquer que seja o estado da nota:
 * a denegada também prende a conta (e o encerramento do turno). O Caixa vê um dia; uma pendência de ontem some da vista.
 */
function contasEsperandoNota() {
  return prisma.$queryRaw<Array<{ dia: string; quantidade: number }>>`
    SELECT to_char(x."dia", 'YYYY-MM-DD') AS "dia", count(*)::int AS "quantidade"
    FROM (
      SELECT p."dataOperacional" AS "dia" FROM "PdvPedido" p WHERE p."status" = 'AGUARDANDO_NOTA'
      UNION ALL
      SELECT p."dataOperacional" FROM "PdvParte" pt JOIN "PdvPedido" p ON p."id" = pt."pedidoId" WHERE pt."status" = 'AGUARDANDO_NOTA'
    ) x
    GROUP BY x."dia"
    ORDER BY x."dia"`;
}

/** O que o Caixa precisa resolver fora do dia escolhido: contas esperando nota em outros dias e lacunas na numeração. */
/** Notas em contingência de qualquer dia (a conta já fechou, então não estão entre as que esperam nota): prazo e recusa. */
async function contingenciasEmAberto() {
  const notas = await prisma.notaFiscal.findMany({
    where: {
      OR: [
        { estado: "CONTINGENCIA_PENDENTE" },
        // Denegada depois de a conta fechar: a venda ficou sem nota válida (aparece por um mês; depois, só no zip).
        { estado: "DENEGADA", tipoEmissao: "CONTINGENCIA_OFFLINE", createdAt: { gte: new Date(Date.now() - JANELA_DAS_PENDENCIAS_MS) } },
      ],
    },
    orderBy: { createdAt: "asc" }, take: LIMITE_DA_LISTA + 1,
    select: { id: true, serie: true, numero: true, ambiente: true, prazoTransmissaoAte: true, cStat: true, xMotivo: true, pedido: { select: { dataOperacional: true } } },
  });
  return notas.map((n) => ({
    id: n.id, serie: n.serie, numero: n.numero, homologacao: n.ambiente !== "PRODUCAO", dia: n.pedido.dataOperacional.toISOString().slice(0, 10),
    transmitirAte: n.prazoTransmissaoAte, recusa: n.cStat === null ? null : `${n.cStat} ${n.xMotivo ?? ""}`.trim(),
  }));
}

/** Original autorizada junto com a contingência: duas notas válidas para a mesma venda até o contador cancelar a original. */
async function substituicoesPendentes() {
  // Só enquanto o cancelamento por substituição ainda cabe (168 h) e mais dois dias: depois, o PDV não sabe se o contador
  // cancelou; o aviso eterno deixaria de ser lido. A ocorrência continua no zip do mês.
  const ocorrencias = await prisma.fiscalOcorrencia.findMany({
    where: { tipo: "ORIGINAL_AUTORIZADA_NA_CONTINGENCIA", nota: { estado: "SUBSTITUIDA" }, em: { gte: new Date(Date.now() - PRAZO_DA_SUBSTITUICAO_MS - 2 * DIA_MS) } }, orderBy: { em: "desc" }, take: LIMITE_DA_LISTA + 1,
    select: { notaId: true, detalhe: true, nota: { select: { serie: true, numero: true, ambiente: true } } },
  });
  return ocorrencias.map((o) => {
    const d = (o.detalhe ?? {}) as { numeroDaContingencia?: number; cancelarAte?: string };
    return {
      notaId: o.notaId, serie: o.nota.serie, numero: o.nota.numero, homologacao: o.nota.ambiente !== "PRODUCAO",
      numeroDaContingencia: d.numeroDaContingencia ?? null, cancelarAte: d.cancelarAte ?? null,
    };
  });
}

export async function pendenciasFiscais() {
  const [pendentes, registradas, semNota, contingencias, substituicoes] = await Promise.all([
    contasEsperandoNota(),
    prisma.fiscalLacuna.findMany({
      // Produção primeiro e as mais novas no topo: com o teto, as velhas de homologação é que ficam de fora.
      orderBy: [{ ambiente: "desc" }, { registradaEm: "desc" }],
      take: LIMITE_DA_LISTA + 1,
      select: { serie: true, ambiente: true, numero: true, motivo: true, observacao: true, registradaEm: true },
    }),
    numerosSemExplicacao(),
    contingenciasEmAberto(),
    substituicoesPendentes(),
  ]);
  const comoLacuna = (l: { serie: number; ambiente: FiscalAmbiente; numero: number }) => ({
    serie: l.serie, numero: l.numero, homologacao: l.ambiente !== "PRODUCAO",
  });
  return {
    pendentes,
    lacunas: registradas.slice(0, LIMITE_DA_LISTA).map((l) => ({ ...comoLacuna(l), motivo: l.motivo, observacao: l.observacao, registradaEm: l.registradaEm })),
    semExplicacao: semNota.slice(0, LIMITE_DA_LISTA).map(comoLacuna),
    contingencias: contingencias.slice(0, LIMITE_DA_LISTA),
    substituicoes: substituicoes.slice(0, LIMITE_DA_LISTA),
    limiteAtingido: [registradas, semNota, contingencias, substituicoes].some((l) => l.length > LIMITE_DA_LISTA),
  };
}
