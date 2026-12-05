import { listarAnotacoes } from "../anotacoes.service.js";
import { comHora, type Adaptador } from "./tipos.js";

export const anotacoesAdapter: Adaptador = {
  camada: "anotacoes",
  permissao: null,
  async carregar({ inicio, fim }, contexto) {
    const anotacoes = await listarAnotacoes(inicio, fim, contexto?.usuarioId ?? null);
    return {
      itens: anotacoes.map((a) => ({
        id: `anotacoes:${a.id}:${a.date}`, origem: "anotacoes", tipo: "anotacao", titulo: a.title,
        inicio: comHora(a.date, a.startTime), fim: comHora(a.dateEnd, a.endTime), diaInteiro: a.allDay, turno: a.shift,
        ambiente: a.areaId, pessoas: null, status: a.done ? "CONCLUIDA" : null, cor: a.category.color, prioridade: a.priority,
        linkOrigem: `/calendario?anotacao=${a.id}&data=${a.date}`, visibilidade: a.visibility, minha: a.mine,
        // A categoria pode ganhar efeito depois: o que não é público nunca fecha o dia nem vai para a TV.
        sensivel: !a.showOnBoard || a.visibility !== "PUBLICA", efeito: a.visibility === "PUBLICA" ? a.category.effect : "NENHUM",
      })),
    };
  },
};
