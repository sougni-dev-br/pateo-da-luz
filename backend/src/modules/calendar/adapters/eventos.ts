// Painel de eventos: eventos de fora (centro de convenções, teatro, grupos). O público deles não é
// lotação do restaurante, e nenhum valor sai daqui.
import { prisma } from "../../../config/database.js";
import { preverAlmoco } from "../../events/eventos-previsao.js";
import { eventosPorData, historicoParaPrevisao, limites } from "../../events/eventos.service.js";
import { comHora, type Adaptador, type Item, type PrevisaoDoDia } from "./tipos.js";

const COR = "#0E7490";

const comDia = (nome: string, e: { dia: number; totalDias: number }) => (e.totalDias > 1 ? `${nome} · dia ${e.dia} de ${e.totalDias}` : nome);

export const eventosAdapter: Adaptador = {
  camada: "eventos",
  permissao: "events",
  async carregar({ inicio, fim }) {
    const porData = await eventosPorData(prisma, inicio, fim);
    if (porData.size === 0) return { itens: [], previsao: [] };
    const [historico, lim] = await Promise.all([historicoParaPrevisao(prisma, fim), limites(prisma)]);
    const dias = [...porData].sort(([a], [b]) => a.localeCompare(b));
    const itens: Item[] = dias.flatMap(([data, eventos]) => eventos.map((e): Item => ({
      id: `eventos:${e.editionId}:${data}`, origem: "eventos", tipo: "evento_externo",
      titulo: comDia(e.seriesName, e),
      // O nome de um grupo é texto livre e costuma ser o do cliente: a TV mostra só o tipo.
      ...(e.origin === "GRUPO" ? { tituloNaLousa: comDia("Grupo com pacote", e) } : {}),
      // Fim sem início não diz nada; fim menor que o início é depois da meia-noite: fica sem hora.
      inicio: comHora(data, e.startTime), fim: comHora(data, e.startTime && e.endTime && e.endTime >= e.startTime ? e.endTime : null), diaInteiro: !e.startTime, turno: "DIA_TODO",
      ambiente: null, pessoas: null, status: null, cor: COR, prioridade: "NORMAL",
      linkOrigem: `/operacao/eventos?data=${data}`, sensivel: false,
    })));
    const previsao: PrevisaoDoDia[] = dias.flatMap(([date, eventos]) => {
      const p = preverAlmoco({ date, eventos }, historico, lim);
      return p ? [{ data: date, almoco: p.almoco, tamanho: p.tamanho, poucaBase: p.poucaBase }] : [];
    });
    return { itens, previsao };
  },
};
