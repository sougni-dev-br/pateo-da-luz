// Edição da reserva: o que o formulário guarda, o que falta e o que vai ao servidor.
import type { Canal, EdicaoDeReserva, FichaDaReserva, OpcoesDeReserva, Turno } from "../../api/reservations";
import { moneyToMasked } from "../../utils/format";
import { cobrancaParaEnvio, oQueFaltaNaCobranca } from "./cobranca";
import { diaValido } from "./formato";

export function valoresDaFicha(f: FichaDaReserva) {
  return {
    tipo: f.type.id, data: f.date, turno: f.shift as Turno, chegada: f.arrivalTime ?? "",
    adultos: f.adults, pagantes: f.childrenPaid, isentas: f.childrenFree,
    ambiente: f.area?.id ?? "", mesas: f.tables ?? "", canal: (f.channel ?? "") as Canal | "", ocasiao: f.occasion ?? "",
    contatoNome: f.onSiteContactName ?? "", contatoTelefone: f.onSiteContactPhone ?? "",
    restricoes: f.dietaryRestrictions ?? "", cadeirao: f.needsHighChair, acessibilidade: f.needsAccessibility,
    bolo: f.bringsCake, decoracao: f.needsDecoration, observacao: f.notes ?? "",
    comanda: (f.billingMode ?? "") as string, cortesias: f.courtesyPeople, motivoDaCortesia: f.courtesyNotes ?? "",
    temSinal: f.deposit !== null,
    valorDoSinal: moneyToMasked(f.deposit?.amount), dataDoSinal: f.deposit?.date ?? "",
    formaDoSinal: f.deposit?.paymentMethodId ?? "", obsDoSinal: f.deposit?.notes ?? "",
  };
}

export type ValoresDaEdicao = ReturnType<typeof valoresDaFicha>;

/** A forma de um sinal antigo continua na lista, mesmo que tenha sido desativada. */
export function formasComADoSinal(formas: OpcoesDeReserva["paymentMethods"], f: FichaDaReserva) {
  const id = f.deposit?.paymentMethodId;
  if (!id || formas.some((forma) => forma.id === id)) return formas;
  return [...formas, { id, name: f.deposit?.methodLabel ?? "Forma anterior" }];
}

export function oQueFaltaNaEdicao(v: ValoresDaEdicao, hoje: string): string | null {
  if (!diaValido(v.data)) return "Informe a data.";
  if (v.adultos + v.pagantes + v.isentas < 1) return "A reserva precisa de pelo menos 1 pessoa.";
  return oQueFaltaNaCobranca(v, v.adultos + v.pagantes, hoje);
}

const ouNada = (texto: string) => texto.trim() || null;

export function edicaoParaEnvio(v: ValoresDaEdicao, updatedAt: string, semSinal = false): EdicaoDeReserva {
  const cobranca = cobrancaParaEnvio(v);
  return {
    typeId: v.tipo, date: v.data, shift: v.turno, arrivalTime: v.chegada || null,
    adults: v.adultos, childrenPaid: v.pagantes, childrenFree: v.isentas,
    areaId: v.ambiente || null, tables: ouNada(v.mesas), channel: v.canal || null, occasion: ouNada(v.ocasiao),
    onSiteContactName: ouNada(v.contatoNome), onSiteContactPhone: ouNada(v.contatoTelefone),
    dietaryRestrictions: ouNada(v.restricoes), needsHighChair: v.cadeirao, needsAccessibility: v.acessibilidade,
    bringsCake: v.bolo, needsDecoration: v.decoracao, notes: ouNada(v.observacao),
    billingMode: cobranca.billingMode ?? null, courtesyPeople: cobranca.courtesyPeople ?? 0,
    courtesyNotes: cobranca.courtesyNotes ?? null, deposit: cobranca.deposit ?? null,
    updatedAt,
    ...(semSinal ? { keepDeposit: true as const } : {}),
  };
}
