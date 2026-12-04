import { describe, expect, test } from "vitest";

import type { CalendarItem, CalendarView } from "../../../api/client";
import { doDia, gradeDoMes, lerEscondidas, gravarEscondidas, resumoDoDia } from "../logica";

// Dados fictícios (repositório público).
export const item = (campos: Partial<CalendarItem> & { id: string }): CalendarItem => ({
  origem: "anotacoes", tipo: "anotacao", titulo: campos.id, inicio: "2026-12-10", fim: "2026-12-10", diaInteiro: true, turno: "DIA_TODO",
  ambiente: null, pessoas: null, status: null, cor: "#2F5F98", prioridade: "NORMAL", linkOrigem: null, sensivel: false, ...campos,
});
const visao = (campos: Partial<CalendarView> = {}): CalendarView => ({
  inicio: "2026-11-29", fim: "2027-01-02", hoje: "2026-12-04", fontes: [], itens: [], previsao: [], alertas: [], ...campos,
});

describe("grade do mês", () => {
  test("semanas completas, de domingo a sábado", () => {
    const g = gradeDoMes("2026-12");
    expect([g.inicio, g.fim, g.semanas.length]).toEqual(["2026-11-29", "2027-01-02", 5]);
    expect(g.semanas.every((s) => s.length === 7)).toBe(true);
  });

  test.each([["2026-02", 4], ["2026-08", 6]])("%s tem %i semanas e cabe no limite de 62 dias", (mes, semanas) => {
    expect(gradeDoMes(mes).semanas).toHaveLength(semanas);
  });
});

describe("dia", () => {
  test("item de vários dias aparece em cada um, e o das 23h30 só no seu", () => {
    const itens = [item({ id: "longo", inicio: "2026-12-09", fim: "2026-12-11" }), item({ id: "tarde", inicio: "2026-12-10T23:30", fim: "2026-12-10T23:59" })];
    expect(doDia(itens, "2026-12-10").map((i) => i.id)).toEqual(["longo", "tarde"]);
    expect(doDia(itens, "2026-12-11").map((i) => i.id)).toEqual(["longo"]);
  });

  test("urgente primeiro, depois dia inteiro, depois por horário", () => {
    const itens = [item({ id: "b", inicio: "2026-12-10T15:00" }), item({ id: "a", inicio: "2026-12-10T09:00" }), item({ id: "inteiro" }), item({ id: "urgente", inicio: "2026-12-10T20:00", prioridade: "URGENTE" })];
    expect(doDia(itens, "2026-12-10").map((i) => i.id)).toEqual(["urgente", "inteiro", "a", "b"]);
  });

  test("separa datas e folgas do resto e escolhe o alerta mais grave", () => {
    const r = resumoDoDia(visao({
      itens: [item({ id: "natal", origem: "datas", tipo: "feriado" }), item({ id: "f1", origem: "folgas", tipo: "folga" }), item({ id: "f2", origem: "folgas", tipo: "ferias" }), item({ id: "nota" })],
      alertas: [{ data: "2026-12-10", tipo: "x", gravidade: "info", mensagem: "m", itens: [] }, { data: "2026-12-10", tipo: "y", gravidade: "conflito", mensagem: "n", itens: [] }],
      previsao: [{ data: "2026-12-10", almoco: 120, tamanho: "MEDIO", poucaBase: false }],
    }), "2026-12-10", []);
    expect([r.datas.length, r.folgas.length, r.itens.map((i) => i.id), r.gravidade, r.previsao?.almoco]).toEqual([1, 2, ["nota"], "conflito", 120]);
  });

  test("camada escondida some dos itens e da previsão, mas o alerta continua", () => {
    const r = resumoDoDia(visao({
      itens: [item({ id: "ev", origem: "eventos", tipo: "evento_externo" })],
      alertas: [{ data: "2026-12-10", tipo: "y", gravidade: "atencao", mensagem: "n", itens: ["ev"] }],
      previsao: [{ data: "2026-12-10", almoco: 120, tamanho: "MEDIO", poucaBase: false }],
    }), "2026-12-10", ["eventos"]);
    expect([r.itens, r.previsao, r.alertas.length]).toEqual([[], null, 1]);
  });
});

describe("preferência de camadas", () => {
  test("guarda por usuário e ignora lixo no armazenamento", () => {
    gravarEscondidas("u1", ["folgas"]);
    expect(lerEscondidas("u1")).toEqual(["folgas"]);
    expect(lerEscondidas("u2")).toEqual([]);
    localStorage.setItem("calendario:camadas:u1", "{quebrado");
    expect(lerEscondidas("u1")).toEqual([]);
    localStorage.setItem("calendario:camadas:u1", '["inventada","datas"]');
    expect(lerEscondidas("u1")).toEqual(["datas"]);
  });
});
