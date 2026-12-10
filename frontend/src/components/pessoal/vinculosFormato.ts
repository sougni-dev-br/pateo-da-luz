/** "1.234,56" (campo com máscara) → 1234.56; vazio = 0. */
export function valorDoCampo(texto: string): number {
  const n = Number(texto.replace(/\./g, "").replace(",", "."));
  return Number.isFinite(n) ? n : 0;
}

/** aaaa-mm-dd → dd/mm/aaaa, sem passar por Date (fuso). */
export function dataBr(iso: string | null): string {
  return iso ? iso.slice(0, 10).split("-").reverse().join("/") : "—";
}

export function numeroDeRegistro(numero: number): string {
  return String(numero).padStart(4, "0");
}
