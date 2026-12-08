// Caixa › Cupons: as NFC-e do dia operacional, uma linha por conta (ou parte da conta dividida), com a reimpressão.
import type { NotaEstado } from "@prisma/client";

import { prisma } from "../../config/database.js";
import { comoTexto, somar } from "../../shared/dinheiro.js";
import { dadosDoDanfe } from "../fiscal/emissao/danfe.service.js";
import { conflito, naoEncontrado } from "./pdv.erros.js";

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
type Escolha = Pick<Linha, "pedidoId" | "parteId" | "estado">;

function buscar(dia: string) {
  return prisma.notaFiscal.findMany({
    // DESCARTADA: a SEFAZ não recebeu e a conta seguiu com outra nota de mesmo número; não é cupom.
    where: { estado: { not: "DESCARTADA" }, pedido: { dataOperacional: new Date(`${dia}T00:00:00Z`) } },
    orderBy: { createdAt: "desc" },
    // Um a mais que o teto: só assim dá para saber que houve corte.
    take: LIMITE_DO_DIA + 1,
    select: {
      id: true, numero: true, serie: true, ambiente: true, estado: true, valor: true, dhEmi: true, autorizadaEm: true, cStat: true, xMotivo: true,
      pedidoId: true, parteId: true, createdAt: true,
      parte: { select: { ordem: true, consumidorDocumento: true, consumidorTipo: true } },
      pedido: {
        select: {
          consumidorDocumento: true,
          consumidorTipo: true,
          turno: { select: { numero: true } },
          comanda: { select: { numero: true, mesa: { select: { numero: true } } } },
        },
      },
    },
  });
}

/**
 * Um cupom por conta (ou parte): a conta pode ter tido nota recusada e refeita, ou uma tentativa recusada
 * depois da autorizada. Vale a autorizada; sem nenhuma, a mais recente (as notas chegam da mais nova para a mais velha).
 * Cancelada não vale: no PDV ela só aparece quando a SEFAZ diz que a nota foi cancelada por fora, e a conta
 * segue com outra nota — que é a que o caixa precisa ver, ainda que pendente ou recusada.
 */
export function cupomPorConta<T extends Escolha>(notas: T[]): T[] {
  const escolhida = new Map<string, T>();
  for (const n of notas) {
    const chave = `${n.pedidoId}:${n.parteId ?? ""}`;
    const atual = escolhida.get(chave);
    if (!atual || (atual.estado !== "AUTORIZADA" && n.estado === "AUTORIZADA")) escolhida.set(chave, n);
  }
  return [...escolhida.values()];
}

export async function cuponsDoDia(dia: string) {
  const todas = await buscar(dia);
  const limiteAtingido = todas.length > LIMITE_DO_DIA;
  const notas = cupomPorConta(todas.slice(0, LIMITE_DO_DIA));
  const cupons = notas
    .map((n) => ({
      id: n.id,
      numero: n.numero,
      serie: n.serie,
      homologacao: n.ambiente !== "PRODUCAO",
      estado: n.estado,
      valor: comoTexto(n.valor),
      emitidaEm: n.dhEmi,
      autorizadaEm: n.autorizadaEm,
      motivo: n.estado === "AUTORIZADA" ? null : n.xMotivo,
      turno: n.pedido.turno.numero,
      mesa: n.pedido.comanda.mesa?.numero ?? null,
      comanda: n.pedido.comanda.numero,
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

/** Reimpressão a partir do Caixa: só nota autorizada. */
export async function danfeDoCupom(notaId: string) {
  const nota = await prisma.notaFiscal.findUnique({ where: { id: notaId }, select: { pedidoId: true, parteId: true, estado: true } });
  if (!nota) throw naoEncontrado("Cupom");
  if (nota.estado !== "AUTORIZADA") throw conflito("Só cupom autorizado pode ser reimpresso.");
  return dadosDoDanfe(nota.pedidoId, nota.parteId);
}
