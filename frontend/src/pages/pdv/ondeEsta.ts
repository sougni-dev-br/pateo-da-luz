/** Como a conta é chamada nas telas. O balcão usa "nº" para não se confundir com a comanda numerada do cliente. */
export function ondeEsta({ mesa, cartao, numero }: { mesa: number | null; cartao?: number | null; numero: number }) {
  if (mesa !== null) return cartao != null ? `Mesa ${mesa} · Comanda ${cartao}` : `Mesa ${mesa}`;
  return cartao != null ? `Comanda ${cartao}` : `Balcão · nº ${numero}`;
}
