import { listarDatas } from "../cadastros.service.js";
import type { Adaptador } from "./tipos.js";

const COR_FERIADO = "#B42318";
const COR_DATA = "#7A4EC2";

export const datasAdapter: Adaptador = {
  camada: "datas",
  permissao: null,
  async carregar(periodo) {
    const { datas = [] } = await listarDatas(periodo);
    return {
      itens: datas.map((d) => ({
        id: `datas:${d.data}:${d.regraId ?? d.nome}`, origem: "datas", tipo: d.feriado ? "feriado" : "data", titulo: d.nome,
        inicio: d.data, fim: d.data, diaInteiro: true, turno: "DIA_TODO", ambiente: null, pessoas: null,
        status: d.altaDemanda ? "ALTA_DEMANDA" : null, cor: d.feriado ? COR_FERIADO : COR_DATA,
        prioridade: d.altaDemanda ? "IMPORTANTE" : "NORMAL", linkOrigem: null,
        // Data interna é assunto da casa; feriado de lei aparece sempre.
        sensivel: d.escopo === "INTERNA" && !d.feriado,
      })),
    };
  },
};
