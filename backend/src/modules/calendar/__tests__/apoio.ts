// Banco de mentira das rotas do Calendário. Dados sempre fictícios (repositório público).
export const categoria = {
  id: "cat1", name: "Lembrete", nameKey: "lembrete", color: "#2F5F98", icon: "bell", effect: "NENHUM", isActive: true, sortOrder: 1,
  createdAt: new Date("2026-12-01T12:00:00Z"), updatedAt: new Date("2026-12-01T12:00:00Z"),
};

export const dia = (texto: string) => new Date(`${texto}T00:00:00Z`);

/** Os mocks de escrita devolvem o que foi gravado: o aninhado ({ create }) volta como lista, como no Prisma. */
const comoLista = (valor: unknown) => (Array.isArray(valor) ? valor : (valor as { create?: unknown[] } | undefined)?.create ?? []);

export const registro = (campos: Record<string, unknown> = {}) => comListas({
  id: "n1", title: "Entrega de bebidas", description: null, categoryId: "cat1", category: categoria,
  startDate: dia("2026-12-07"), endDate: dia("2026-12-07"), allDay: true, startTime: null, endTime: null, shift: "DIA_TODO",
  areaId: null, priority: "NORMAL", recurrence: "NENHUMA", weekdays: [], recurrenceUntil: null, doneAt: null, doneById: null,
  showOnBoard: false, visibility: "PUBLICA", sharedGroups: [], sharedUsers: [], createdById: "u1", updatedById: null, deletedAt: null, deletedById: null,
  createdAt: new Date("2026-12-01T12:00:00Z"), updatedAt: new Date("2026-12-01T12:00:00Z"), completions: [],
  ...campos,
});

function comListas<T extends { sharedGroups: unknown; sharedUsers: unknown }>(r: T) {
  return { ...r, sharedGroups: comoLista(r.sharedGroups), sharedUsers: comoLista(r.sharedUsers) };
}

export const corpo = (campos: Record<string, unknown> = {}) => ({
  title: "Entrega de bebidas", description: null, categoryId: "cat1", startDate: "2026-12-07", endDate: "2026-12-07",
  allDay: true, startTime: null, endTime: null, shift: "DIA_TODO", areaId: null, priority: "NORMAL",
  recurrence: "NENHUMA", weekdays: [], recurrenceUntil: null, showOnBoard: false,
  ...campos,
});
