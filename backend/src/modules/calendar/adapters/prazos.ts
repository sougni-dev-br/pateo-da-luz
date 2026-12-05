// Prazos dos eventos reservados: confirmação de convidados e parcelas pendentes. Nenhum valor sai daqui,
// e as parcelas só são consultadas para quem pode ver os valores de eventos.
import { prisma } from "../../../config/database.js";
import { dataDoDia, diaDe, hojeEmSaoPaulo } from "../../reservations/reservations.rules.js";
import type { Adaptador, Item, Periodo, Pode } from "./tipos.js";

const COR = "#B45309";
const ANTECEDENCIA_PADRAO = 7;

const comCliente = { id: true, customer: { select: { name: true } } } as const;

type Prazo = { id: string; titulo: string; data: Date; reservaId: string; avisoDias: number };

const convidados = (inicio: Date, fim: Date) =>
  prisma.reservationEvent.findMany({
    where: {
      finalGuests: null, guestConfirmDeadline: { gte: inicio, lte: fim },
      commercialStatus: { notIn: ["PERDIDO", "REALIZADO"] }, reservation: { status: { in: ["PRE_RESERVA", "CONFIRMADA"] } },
    },
    select: { id: true, guestConfirmDeadline: true, reservation: { select: comCliente } },
  });

const parcelas = (inicio: Date, fim: Date) =>
  prisma.reservationEventInstallment.findMany({
    where: { status: "PENDENTE", dueDate: { gte: inicio, lte: fim }, event: { commercialStatus: { not: "PERDIDO" } } },
    select: { id: true, kind: true, sequence: true, dueDate: true, event: { select: { reservation: { select: comCliente } } } },
  });

async function carregarPrazos({ inicio, fim }: Periodo, comParcelas: boolean): Promise<Prazo[]> {
  const [de, ate] = [dataDoDia(inicio), dataDoDia(fim)];
  const [config, eventos, pendentes] = await Promise.all([
    prisma.reservationSettings.findUnique({ where: { id: "singleton" } }),
    convidados(de, ate),
    comParcelas ? parcelas(de, ate) : [],
  ]);
  return [
    ...eventos.map((e) => ({
      id: `prazos:convidados:${e.id}`, titulo: `Confirmar convidados · ${e.reservation.customer.name}`,
      data: e.guestConfirmDeadline!, reservaId: e.reservation.id, avisoDias: config?.guestDeadlineAlertDays ?? ANTECEDENCIA_PADRAO,
    })),
    ...pendentes.map((p) => ({
      id: `prazos:parcela:${p.id}`,
      titulo: `${p.kind === "SINAL" ? "Sinal" : `Parcela ${p.sequence}`} a receber · ${p.event.reservation.customer.name}`,
      data: p.dueDate, reservaId: p.event.reservation.id, avisoDias: config?.installmentAlertDays ?? ANTECEDENCIA_PADRAO,
    })),
  ];
}

export const prazosAdapter: Adaptador = {
  camada: "prazos",
  permissao: "reservation-events",
  ressalva: (pode) => (pode("reservation-events-values") ? undefined : "Parcelas não exibidas: sem permissão para ver os valores de eventos."),
  async carregar(periodo, contexto) {
    const pode: Pode = contexto?.pode ?? (() => false);
    const hoje = hojeEmSaoPaulo();
    const prazos = await carregarPrazos(periodo, pode("reservation-events-values"));
    // O detalhe do evento fica na tela da reserva: sem acesso a ela, o item não vira link.
    const abreReserva = pode("reservations");
    const itens: Item[] = prazos.map(({ id, titulo, data, reservaId, avisoDias }) => {
      const dia = diaDe(data);
      return {
        id, origem: "prazos", tipo: "prazo", titulo, inicio: dia, fim: dia, diaInteiro: true, turno: "DIA_TODO",
        ambiente: null, pessoas: null, status: dia < hoje ? "ATRASADO" : null, cor: COR, prioridade: "NORMAL",
        linkOrigem: abreReserva ? `/reservas/${reservaId}` : null, sensivel: true, avisoDias,
      };
    });
    return { itens };
  },
};
