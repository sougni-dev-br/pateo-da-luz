// O módulo Reservas & Eventos ainda não está no sistema: as camadas aparecem como indisponíveis,
// nunca como uma lista vazia.
import type { Adaptador, Camada } from "./tipos.js";

const ausente = (camada: Camada, indisponivel: string): Adaptador => ({
  camada, permissao: null, indisponivel, carregar: async () => ({ itens: [] }),
});

export const reservasAdapter = ausente("reservas", "O módulo Reservas & Eventos ainda não está disponível.");
export const prazosAdapter = ausente("prazos", "Os prazos dependem do módulo Reservas & Eventos, ainda não disponível.");
