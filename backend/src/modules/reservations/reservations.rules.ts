// Regras de reserva que não dependem de banco.

export const STATUS = ["PRE_RESERVA", "CONFIRMADA", "CHEGOU", "CONCLUIDA", "CANCELADA", "NO_SHOW"] as const;
/** Cada pessoa paga a sua, ou a mesa inteira numa comanda só. */
export const COMANDAS = ["INDIVIDUAL", "UNICA"] as const;

export const TURNOS = ["ALMOCO", "HAPPY_HOUR", "JANTAR"] as const;
export type Status = (typeof STATUS)[number];
export type Turno = (typeof TURNOS)[number];

export const ROTULO: Record<Status, string> = {
  PRE_RESERVA: "Pré-reserva", CONFIRMADA: "Confirmada", CHEGOU: "Chegou", CONCLUIDA: "Concluída", CANCELADA: "Cancelada", NO_SHOW: "Não compareceu",
};

export const PROXIMOS: Record<Status, Status[]> = {
  PRE_RESERVA: ["CONFIRMADA", "CHEGOU", "CANCELADA", "NO_SHOW"],
  CONFIRMADA: ["CHEGOU", "CANCELADA", "NO_SHOW"],
  CHEGOU: ["CONCLUIDA"],
  CONCLUIDA: [],
  CANCELADA: [],
  NO_SHOW: [],
};

/** Correção de engano: um passo para trás, com permissão de aprovar. */
export const DESFAZER: Partial<Record<Status, Status>> = {
  CONCLUIDA: "CHEGOU", CHEGOU: "CONFIRMADA", NO_SHOW: "CONFIRMADA", CANCELADA: "PRE_RESERVA",
};

/** Só nestes status ainda dá para remarcar: depois disso a data faz parte do histórico. */
export const REMARCAVEIS: Status[] = ["PRE_RESERVA", "CONFIRMADA"];

/** "AAAA-MM-DD" do dia corrente no restaurante. */
export const hojeEmSaoPaulo = (agora = new Date()) =>
  new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(agora);

export const dataDoDia = (dia: string) => new Date(`${dia}T00:00:00Z`);
export const diaDe = (data: Date) => data.toISOString().slice(0, 10);

export function erroDeTransicao(de: Status, para: Status, dia: string, hoje: string): string | null {
  if (!PROXIMOS[de].includes(para)) return `Uma reserva "${ROTULO[de]}" não pode passar para "${ROTULO[para]}".`;
  if ((para === "NO_SHOW" || para === "CHEGOU") && dia > hoje) {
    return `"${ROTULO[para]}" só pode ser registrado na data da reserva ou depois.`;
  }
  return null;
}

type Pessoas = { adults: number; childrenPaid: number; childrenFree: number };
export const totalPrevisto = ({ adults, childrenPaid, childrenFree }: Pessoas) => adults + childrenPaid + childrenFree;

export const codigoDaReserva = (ano: number, numero: number) => `RES-${ano}-${String(numero).padStart(6, "0")}`;

const OCUPAM_LUGAR: Status[] = ["PRE_RESERVA", "CONFIRMADA", "CHEGOU", "CONCLUIDA"];

export type ReservaDaLotacao = Pessoas & { date: string; shift: Turno; status: Status; actualPeople: number | null };
export type Lotacao = {
  date: string; shift: Turno; people: number; preReservationPeople: number; reservations: number;
  capacity: number | null; level: "OK" | "WARNING" | "FULL" | null;
};

function nivel(pessoas: number, capacidade: number | null, avisoPct: number): Lotacao["level"] {
  if (!capacidade) return null;
  if (pessoas >= capacidade) return "FULL";
  return pessoas * 100 >= capacidade * avisoPct ? "WARNING" : "OK";
}

export function lotacao(reservas: ReservaDaLotacao[], turnos: Array<{ shift: Turno; capacity: number | null }>, avisoPct: number): Lotacao[] {
  const grupos = new Map<string, ReservaDaLotacao[]>();
  for (const reserva of reservas.filter((r) => OCUPAM_LUGAR.includes(r.status))) {
    const chave = `${reserva.date}|${TURNOS.indexOf(reserva.shift)}`;
    grupos.set(chave, [...(grupos.get(chave) ?? []), reserva]);
  }
  const somar = (lista: ReservaDaLotacao[]) => lista.reduce((soma, r) => soma + (r.actualPeople ?? totalPrevisto(r)), 0);

  return [...grupos.keys()].sort().map((chave) => {
    const lista = grupos.get(chave)!;
    const { date, shift } = lista[0];
    const people = somar(lista);
    const capacity = turnos.find((t) => t.shift === shift)?.capacity ?? null;
    return {
      date, shift, people, preReservationPeople: somar(lista.filter((r) => r.status === "PRE_RESERVA")),
      reservations: lista.length, capacity, level: nivel(people, capacity, avisoPct),
    };
  });
}
