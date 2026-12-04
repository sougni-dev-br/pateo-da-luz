import { listarAnotacoes } from "../anotacoes.service.js";
import { comHora, type Adaptador } from "./tipos.js";

export const anotacoesAdapter: Adaptador = {
  camada: "anotacoes",
  permissao: null,
  async carregar({ inicio, fim }) {
    const anotacoes = await listarAnotacoes(inicio, fim);
    return {
      itens: anotacoes.map((a) => ({
        id: `anotacoes:${a.id}:${a.date}`, origem: "anotacoes", tipo: "anotacao", titulo: a.title,
        inicio: comHora(a.date, a.startTime), fim: comHora(a.dateEnd, a.endTime), diaInteiro: a.allDay, turno: a.shift,
        ambiente: a.areaId, pessoas: null, status: a.done ? "CONCLUIDA" : null, cor: a.category.color, prioridade: a.priority,
        linkOrigem: `/calendario?anotacao=${a.id}&data=${a.date}`, sensivel: !a.showOnBoard, efeito: a.category.effect,
      })),
    };
  },
};
