// Reservas: rótulos, períodos da agenda, filtros no endereço e telefone.
import { STATUS_DA_RESERVA, TURNOS, type Canal, type MotivoDePerda, type StatusDaReserva, type Turno } from "../../api/reservations";
import type { StatusTone } from "../../design-system";

export const ROTULO_DO_TURNO: Record<Turno, string> = { ALMOCO: "Almoço", HAPPY_HOUR: "Happy hour", JANTAR: "Jantar" };
export const SITUACAO: Record<StatusDaReserva, { rotulo: string; tom: StatusTone }> = {
  PRE_RESERVA: { rotulo: "Pré-reserva", tom: "warning" },
  CONFIRMADA: { rotulo: "Confirmada", tom: "info" },
  CHEGOU: { rotulo: "Chegou", tom: "success" },
  CONCLUIDA: { rotulo: "Concluída", tom: "neutral" },
  CANCELADA: { rotulo: "Cancelada", tom: "danger" },
  NO_SHOW: { rotulo: "Não compareceu", tom: "danger" },
};
export const ROTULO_DO_MOTIVO_DE_PERDA: Record<MotivoDePerda, string> = {
  PRECO: "Preço", DATA: "Data", CONCORRENTE: "Concorrente", DESISTENCIA: "Desistência", OUTRO: "Outro",
};

export const composicaoDasPessoas = (r: { adults: number; childrenPaid: number; childrenFree: number }) => [
  `${r.adults} ad.`, r.childrenPaid ? `${r.childrenPaid} cri. pag.` : "", r.childrenFree ? `${r.childrenFree} cri. isen.` : "",
].filter(Boolean).join(" · ");

/** Instante do servidor no fuso do restaurante. */
export const momentoBr = (instante: string) =>
  new Intl.DateTimeFormat("pt-BR", { timeZone: "America/Sao_Paulo", day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" })
    .format(new Date(instante));

export const ROTULO_DO_CANAL: Record<Canal, string> = {
  TELEFONE: "Telefone", WHATSAPP: "WhatsApp", INSTAGRAM: "Instagram", PRESENCIAL: "Presencial", SITE: "Site", OUTRO: "Outro",
};

export const VISOES = ["dia", "semana", "mes"] as const;
export type Visao = (typeof VISOES)[number];
export const ROTULO_DA_VISAO: Record<Visao, string> = { dia: "Dia", semana: "Semana", mes: "Mês" };

// Datas de calendário: sempre em UTC, para o fuso do aparelho não trocar o dia.
const comoData = (dia: string) => new Date(`${dia}T00:00:00Z`);
const comoDia = (data: Date) => data.toISOString().slice(0, 10);

/** Os anos limitados evitam que um endereço digitado à mão (9999-12-31) trave a montagem do período. */
export const diaValido = (dia: string) =>
  /^20\d{2}-\d{2}-\d{2}$/.test(dia) && !Number.isNaN(comoData(dia).getTime()) && comoDia(comoData(dia)) === dia;

export function somarDias(dia: string, dias: number) {
  const data = comoData(dia);
  data.setUTCDate(data.getUTCDate() + dias);
  return comoDia(data);
}

function primeiroDoMes(dia: string, deslocamento = 0) {
  const data = comoData(dia);
  return comoDia(new Date(Date.UTC(data.getUTCFullYear(), data.getUTCMonth() + deslocamento, 1)));
}

/** 0 = segunda … 6 = domingo. */
export const posicaoNaSemana = (dia: string) => (comoData(dia).getUTCDay() + 6) % 7;

export function periodoDaVisao(visao: Visao, dia: string): { from: string; to: string } {
  if (visao === "dia") return { from: dia, to: dia };
  if (visao === "semana") {
    const segunda = somarDias(dia, -posicaoNaSemana(dia));
    return { from: segunda, to: somarDias(segunda, 6) };
  }
  return { from: primeiroDoMes(dia), to: somarDias(primeiroDoMes(dia, 1), -1) };
}

export function diasDoPeriodo({ from, to }: { from: string; to: string }) {
  const dias: string[] = [];
  for (let dia = from; dia <= to; dia = somarDias(dia, 1)) dias.push(dia);
  return dias;
}

export function moverPeriodo(visao: Visao, dia: string, passos: number) {
  if (visao === "mes") return primeiroDoMes(dia, passos);
  return somarDias(dia, visao === "semana" ? 7 * passos : passos);
}

const formatar = (dia: string, opcoes: Intl.DateTimeFormatOptions) =>
  new Intl.DateTimeFormat("pt-BR", { timeZone: "UTC", ...opcoes }).format(comoData(dia));

/** Só a data de um instante do servidor, no fuso do restaurante. */
export const dataDoInstante = (instante: string) =>
  new Intl.DateTimeFormat("pt-BR", { timeZone: "America/Sao_Paulo", day: "2-digit", month: "2-digit", year: "numeric" }).format(new Date(instante));

export const diaBr = (dia: string) => formatar(dia, { day: "2-digit", month: "2-digit", year: "numeric" });
export const diaCurto = (dia: string) => formatar(dia, { day: "2-digit", month: "2-digit" });
export const diaDaSemana = (dia: string) => formatar(dia, { weekday: "long" });
export const diaPorExtenso = (dia: string) => `${diaDaSemana(dia)}, ${diaBr(dia)}`;

const maiuscula = (texto: string) => texto.charAt(0).toUpperCase() + texto.slice(1);
const mesPorExtenso = (dia: string) => formatar(dia, { month: "long" });

export function tituloDoPeriodo(visao: Visao, dia: string) {
  const ano = dia.slice(0, 4);
  if (visao === "dia") return `${Number(dia.slice(8))} de ${mesPorExtenso(dia)} ${ano}`;
  if (visao === "mes") return `${maiuscula(mesPorExtenso(dia))} ${ano}`;
  const { from, to } = periodoDaVisao("semana", dia);
  return `${diaCurto(from)} a ${diaBr(to)}`;
}

export type SituacaoDoPeriodo = { atual: boolean; texto: string; andamento: number | null };

/** A linha abaixo do título: onde o período mostrado está em relação a hoje. */
export function situacaoDoPeriodo(visao: Visao, dia: string, hoje: string): SituacaoDoPeriodo {
  const { from, to } = periodoDaVisao(visao, dia);
  const atual = from <= hoje && hoje <= to;
  const futuro = from > hoje;
  if (visao === "dia") {
    const quando = atual ? "hoje" : dia === somarDias(hoje, 1) ? "amanhã" : futuro ? "dia futuro" : "dia encerrado";
    return { atual, texto: `${maiuscula(diaDaSemana(dia))} · ${quando}`, andamento: null };
  }
  const nome = visao === "semana" ? "Semana" : "Mês";
  if (!atual) {
    const fim = visao === "semana" ? "encerrada" : "encerrado";
    return { atual, texto: `${nome} ${futuro ? "ainda não começou" : fim}`, andamento: null };
  }
  const dias = diasDoPeriodo({ from, to });
  const decorridos = dias.indexOf(hoje) + 1;
  return { atual, texto: `Em andamento · dia ${decorridos} de ${dias.length}`, andamento: (decorridos / dias.length) * 100 };
}

export type FiltrosDaTela = { visao: Visao; data: string; turno: Turno | ""; status: StatusDaReserva | ""; tipo: string };

const escolhido = <T extends string>(opcoes: readonly T[], valor: string | null): T | "" =>
  opcoes.includes(valor as T) ? (valor as T) : "";

export function lerFiltros(params: URLSearchParams, hoje: string): FiltrosDaTela {
  const data = params.get("data") ?? "";
  return {
    visao: escolhido(VISOES, params.get("visao")) || "dia",
    data: diaValido(data) ? data : hoje,
    turno: escolhido(TURNOS, params.get("turno")),
    status: escolhido(STATUS_DA_RESERVA, params.get("status")),
    tipo: params.get("tipo") ?? "",
  };
}

export const enderecoDaAgenda = (filtros: FiltrosDaTela): Record<string, string> =>
  Object.fromEntries(Object.entries(filtros).filter(([, valor]) => valor !== ""));

export const digitosDoTelefone = (telefone: string) => telefone.replace(/\D/g, "");

/** Número completo: 10 ou 11 dígitos no Brasil; com "+", o que o servidor aceitar. */
export function telefonePronto(telefone: string) {
  const digitos = digitosDoTelefone(telefone).length;
  return telefone.trim().startsWith("+") ? digitos >= 8 : digitos >= 10;
}

export function telefoneLegivel(e164: string | null) {
  if (!e164) return "";
  const br = /^\+55(\d{2})(\d{4,5})(\d{4})$/.exec(e164);
  return br ? `(${br[1]}) ${br[2]}-${br[3]}` : e164;
}

export const textoDePessoas = (n: number) => `${n} ${n === 1 ? "pessoa" : "pessoas"}`;
export const textoDaLotacao = (pessoas: number, capacidade: number | null) =>
  capacidade ? `${pessoas} de ${capacidade} pessoas` : textoDePessoas(pessoas);

const HORA_DO_JANTAR = 15;
export const horaInicialDoTurno = (agora: Date = new Date()): Turno => (agora.getHours() < HORA_DO_JANTAR ? "ALMOCO" : "JANTAR");

let sequencia = 0;
/** Identifica um preenchimento do cadastro: o servidor não grava duas vezes o mesmo. */
export function novoIdentificador(cripto: Pick<Crypto, "randomUUID"> | null = globalThis.crypto) {
  // randomUUID só existe em endereço seguro (https ou localhost).
  if (typeof cripto?.randomUUID === "function") return cripto.randomUUID();
  sequencia += 1;
  return `r-${Date.now().toString(36)}-${sequencia}-${Math.random().toString(36).slice(2, 10)}`;
}
