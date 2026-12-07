// Orçamento do evento: o rascunho da tela, o que falta e o que vai ao servidor.
import type { DadosDoEvento, Evento } from "../../../api/reservationEvents";
import { moneyToMasked, numeroBr } from "../../../utils/format";
import { linkSeguro } from "./formato";

export type RascunhoDoOrcamento = {
  pacote: string; cardapio: string; preco: string; desconto: string; minimo: string; confirmados: string;
  prazo: string; responsavel: string; link: string;
};

export const soDigitos = (bruto: string) => bruto.replace(/\D/g, "").slice(0, 4);

export const rascunhoDoOrcamento = (e: Evento | null): RascunhoDoOrcamento => ({
  pacote: e?.packageName ?? "",
  cardapio: e?.menuDescription ?? "",
  preco: moneyToMasked(e?.pricePerPerson),
  desconto: e?.discountAmount ? moneyToMasked(e.discountAmount) : "",
  minimo: e?.minGuests == null ? "" : String(e.minGuests),
  confirmados: e?.finalGuests == null ? "" : String(e.finalGuests),
  prazo: e?.guestConfirmDeadline ?? "",
  responsavel: e?.responsibleUserId ?? "",
  link: e?.documentUrl ?? "",
});

export function oQueFaltaNoOrcamento({ link }: RascunhoDoOrcamento): string | null {
  if (link.trim() && !linkSeguro(link.trim())) return "Use um link completo, começando com https://";
  return null;
}

const pessoas = (v: string) => (v === "" ? null : Number(v));

export function orcamentoParaEnvio(r: RascunhoDoOrcamento, updatedAt: string | null, comValores: boolean): DadosDoEvento {
  return {
    updatedAt,
    packageName: r.pacote.trim() || null,
    menuDescription: r.cardapio.trim() || null,
    minGuests: pessoas(r.minimo),
    finalGuests: pessoas(r.confirmados),
    guestConfirmDeadline: r.prazo || null,
    responsibleUserId: r.responsavel || null,
    documentUrl: r.link.trim() || null,
    // Sem as chaves, o servidor mantém o preço e o desconto gravados.
    ...(comValores ? { pricePerPerson: r.preco ? numeroBr(r.preco) : null, discountAmount: numeroBr(r.desconto) } : {}),
  };
}
