// Comanda → bytes ESC/POS. As térmicas de cozinha imprimem ASCII com segurança; acentos saem sem o sinal (ã → a),
// para não depender da página de código configurada em cada impressora.
import type { ConteudoDaComanda } from "./comanda.texto.js";

const ESC = 0x1b;
const GS = 0x1d;

export function semAcento(texto: string): string {
  return texto.normalize("NFD").replace(/\p{M}/gu, "").replace(/·/g, "-").replace(/[^\x20-\x7e]/g, "?");
}

export function emEscPos(c: ConteudoDaComanda, segundaVia = false): Buffer {
  const partes: number[] = [ESC, 0x40]; // inicializa
  const linha = (texto: string, grande = false) => {
    partes.push(GS, 0x21, grande ? 0x11 : 0x00, ESC, 0x45, grande ? 1 : 0);
    partes.push(...Buffer.from(semAcento(texto), "ascii"), 0x0a);
  };
  if (segundaVia) linha("** 2a VIA **", true);
  for (const l of c.linhas) linha(l.texto, l.grande);
  partes.push(GS, 0x21, 0x00, ESC, 0x45, 0);
  partes.push(ESC, 0x64, 4); // avança 4 linhas
  partes.push(GS, 0x56, 0x42, 0); // corte parcial
  return Buffer.from(partes);
}
