// Comanda, cortesias e sinal: o que o formulário guarda, o que falta preencher e o que vai ao servidor.
import type { Comanda, NovaReserva } from "../../api/reservations";
import { numeroBr } from "../../utils/format";
import { diaValido } from "./formato";

export const ROTULO_DA_COMANDA: Record<Comanda, string> = { INDIVIDUAL: "Comanda individual", UNICA: "Comanda única" };

export const COBRANCA_VAZIA = {
  comanda: "", cortesias: 0, motivoDaCortesia: "",
  temSinal: false, valorDoSinal: "", dataDoSinal: "", formaDoSinal: "", obsDoSinal: "",
};
export type Cobranca = typeof COBRANCA_VAZIA;

export const textoDeCortesias = (n: number) => `${n} ${n === 1 ? "cortesia" : "cortesias"}`;

export function oQueFaltaNaCobranca(c: Cobranca, pagantes: number, hoje: string): string | null {
  if (c.cortesias > pagantes) return "As cortesias não podem passar do número de adultos e crianças pagantes.";
  if (!c.temSinal) return null;
  if (numeroBr(c.valorDoSinal) <= 0) return "Informe o valor do sinal.";
  if (!diaValido(c.dataDoSinal) || c.dataDoSinal > hoje) return "Informe a data do pagamento do sinal (até hoje).";
  if (!c.formaDoSinal) return "Escolha a forma de pagamento do sinal.";
  return null;
}

type NoPedido = Pick<NovaReserva, "billingMode" | "courtesyPeople" | "courtesyNotes" | "deposit">;

export function cobrancaParaEnvio(c: Cobranca): NoPedido {
  return {
    billingMode: (c.comanda || null) as Comanda | null,
    courtesyPeople: c.cortesias,
    courtesyNotes: c.motivoDaCortesia.trim() || null,
    deposit: c.temSinal
      ? { amount: numeroBr(c.valorDoSinal), date: c.dataDoSinal, paymentMethodId: c.formaDoSinal, notes: c.obsDoSinal.trim() || null }
      : null,
  };
}

export const SINAL_OCULTO = "O sinal desta reserva com evento só aparece para quem tem a permissão de valores de eventos.";
