// Reservas & Eventos: lidas na origem. Vai o nome do cliente; telefone, valores e observações não saem daqui.
import { prisma } from "../../../config/database.js";
import { dataDoDia, diaDe, totalPrevisto, type Status } from "../../reservations/reservations.rules.js";
import { comHora, type Adaptador, type Item } from "./tipos.js";

const OCUPAM_LUGAR: Status[] = ["PRE_RESERVA", "CONFIRMADA", "CHEGOU", "CONCLUIDA"];
/** A partir da aprovação o evento é do restaurante: toma o ambiente inteiro. */
const FECHAM_O_AMBIENTE = ["APROVADO", "CONTRATO_ASSINADO", "REALIZADO"];

const textoDePessoas = (n: number) => (n === 1 ? "1 pessoa" : `${n} pessoas`);

const campos = {
  id: true, date: true, shift: true, status: true, arrivalTime: true, adults: true, childrenPaid: true, childrenFree: true, actualPeople: true, areaId: true, area: { select: { name: true } },
  customer: { select: { name: true } }, type: { select: { name: true, color: true } }, event: { select: { commercialStatus: true } },
} as const;

export const reservasAdapter: Adaptador = {
  camada: "reservas",
  permissao: "reservations",
  async carregar({ inicio, fim }) {
    const reservas = await prisma.reservation.findMany({
      where: { date: { gte: dataDoDia(inicio), lte: dataDoDia(fim) }, status: { in: OCUPAM_LUGAR } },
      select: campos,
      orderBy: [{ date: "asc" }, { arrivalTime: "asc" }],
    });
    const itens: Item[] = reservas.filter((r) => r.event?.commercialStatus !== "PERDIDO").map((r) => {
      const data = diaDe(r.date);
      const pessoas = r.actualPeople ?? totalPrevisto(r);
      const etapa = r.event?.commercialStatus ?? null;
      return {
        id: `reservas:${r.id}`, origem: "reservas", tipo: etapa ? "evento_fechado" : "reserva",
        titulo: `${r.customer.name} · ${r.type.name} · ${textoDePessoas(pessoas)}`,
        inicio: comHora(data, r.arrivalTime), fim: data, diaInteiro: !r.arrivalTime, turno: r.shift,
        ambiente: r.areaId, ambienteNome: r.area?.name ?? null, pessoas, status: etapa ?? r.status, cor: r.type.color, prioridade: "NORMAL",
        linkOrigem: `/reservas/${r.id}`, sensivel: true,
        ...(etapa ? { bloqueiaAmbiente: FECHAM_O_AMBIENTE.includes(etapa), situacaoDaReserva: r.status } : {}),
      };
    });
    return { itens };
  },
};
