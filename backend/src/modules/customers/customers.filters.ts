import type { Prisma } from "@prisma/client";

import { normalizeText } from "../../shared/utils/normalize-text.js";
import { dataDoDia, hojeEmSaoPaulo, type Status } from "../reservations/reservations.rules.js";
import { normalizarTag, type FiltroDeClientes } from "./customers.schema.js";

// Filtros da base de clientes, usados pela busca e pela exportação.

/** Menos dígitos que isto casaria com a base inteira. */
const MIN_DIGITOS_NA_BUSCA = 4;
const UM_DIA_EM_MS = 86_400_000;
const VISITAS: Status[] = ["CHEGOU", "CONCLUIDA"];
const MARCADAS: Status[] = ["PRE_RESERVA", "CONFIRMADA"];

function filtroPorTexto(q: string): Prisma.CustomerWhereInput[] {
  const filtros: Prisma.CustomerWhereInput[] = [];
  const nome = normalizeText(q);
  if (nome) filtros.push({ nameKey: { contains: nome } }, { companyName: { contains: q, mode: "insensitive" } });
  // O zero de discagem não existe no número gravado (E.164).
  const digitos = q.replace(/\D/g, "").replace(/^0+/, "");
  if (digitos.length >= MIN_DIGITOS_NA_BUSCA && /^[+\d\s().-]+$/.test(q)) {
    filtros.push({ phone: { contains: digitos } }, { secondaryPhone: { contains: digitos } });
  }
  return filtros;
}

function inativos(dias: number): Prisma.CustomerWhereInput {
  const hoje = dataDoDia(hojeEmSaoPaulo());
  const corte = new Date(hoje.getTime() - dias * UM_DIA_EM_MS);
  return {
    reservations: {
      some: { status: { in: VISITAS } },
      // Quem veio depois do corte, ou já tem reserva marcada, não está sumido.
      none: { OR: [{ status: { in: VISITAS }, date: { gt: corte } }, { status: { in: MARCADAS }, date: { gte: hoje } }] },
    },
  };
}

export const usaReservas = ({ inactiveDays, withNoShow }: FiltroDeClientes) => inactiveDays !== undefined || withNoShow !== undefined;

export function filtroDeClientes({ q, tag, sourceId, birthMonth, inactiveDays, withNoShow }: FiltroDeClientes): Prisma.CustomerWhereInput {
  const dasReservas: Prisma.CustomerWhereInput[] = [
    ...(inactiveDays === undefined ? [] : [inativos(inactiveDays)]),
    ...(withNoShow === undefined ? [] : [{ reservations: { [withNoShow ? "some" : "none"]: { status: "NO_SHOW" } } }]),
  ];
  return {
    anonymizedAt: null,
    // Texto que não vira nenhum filtro (só pontuação) não pode devolver a base inteira.
    ...(q ? { OR: filtroPorTexto(q) } : {}),
    ...(tag ? { tags: { has: normalizarTag(tag) } } : {}),
    ...(sourceId ? { sourceId } : {}),
    ...(birthMonth ? { birthMonth } : {}),
    ...(dasReservas.length ? { AND: dasReservas } : {}),
  };
}
