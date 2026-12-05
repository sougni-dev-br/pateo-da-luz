// Quais opções de "Quem vê" a pessoa pode escolher — sem React. O servidor confere de novo.
import type { CalendarNote, CalendarVisibility } from "../../../api/client";

export const NOME_DE_QUEM_VE: Record<CalendarVisibility, string> = { PUBLICA: "Público", GRUPO: "Grupo", PRIVADA: "Só eu" };

export const EXPLICACAO_DE_QUEM_VE: Record<CalendarVisibility, string> = {
  PUBLICA: "Todos com acesso ao Calendário.",
  GRUPO: "Os grupos e as pessoas escolhidos, e quem criou.",
  PRIVADA: "Só quem criou. Nem o administrador vê na tela.",
};

const TODAS: CalendarVisibility[] = ["PUBLICA", "GRUPO", "PRIVADA"];

export function opcoesDeQuemVe(nota: Pick<CalendarNote, "visibility" | "mine"> | null, pode: { criar: boolean; excluir: boolean }): CalendarVisibility[] {
  if (!nota) return pode.criar ? TODAS : ["PRIVADA"];
  if (!nota.mine) return [nota.visibility];
  // Compartilhar exige criar; recolher tira dos outros e exige excluir.
  return TODAS.filter((v) => v === nota.visibility || (v === "PRIVADA" ? pode.excluir : pode.criar));
}
