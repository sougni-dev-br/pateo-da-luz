import { describe, expect, test } from "vitest";

import type { Item } from "../adapters/tipos.js";
import { cruzar } from "../cruzamentos.js";

// Dados fictícios (repositório público).
const item = (campos: Partial<Item> & { id: string }): Item => ({
  origem: "reservas", tipo: "reserva", titulo: campos.id, inicio: "2026-12-10", fim: "2026-12-10", diaInteiro: true, turno: "ALMOCO",
  ambiente: "salao", pessoas: 10, status: "CONFIRMADA", cor: "#000000", prioridade: "NORMAL", linkOrigem: null, sensivel: false, ...campos,
});
const evento = (campos: Partial<Item> = {}) => item({ id: "fechado", tipo: "evento_fechado", bloqueiaAmbiente: true, status: "APROVADO", ...campos });
const nota = (efeito: Item["efeito"], campos: Partial<Item> = {}) =>
  item({ id: "nota", origem: "anotacoes", tipo: "anotacao", status: null, turno: "DIA_TODO", ambiente: null, pessoas: null, efeito, ...campos });
const painel = (campos: Partial<Item> = {}) =>
  item({ id: "painel", origem: "eventos", tipo: "evento_externo", status: null, turno: "DIA_TODO", ambiente: null, pessoas: null, ...campos });

const rodar = (itens: Item[], hoje = "2026-12-01") => cruzar(itens, { inicio: "2026-12-01", fim: "2026-12-31", hoje });
const tipos = (itens: Item[], hoje?: string) => rodar(itens, hoje).map((a) => `${a.data} ${a.tipo}`);

describe("conflitos", () => {
  test("evento que bloqueia x reserva no mesmo dia, turno e ambiente", () => {
    const [alerta] = rodar([evento(), item({ id: "mesa" })]);
    expect(alerta).toMatchObject({ data: "2026-12-10", turno: "ALMOCO", tipo: "evento_x_reserva", gravidade: "conflito", itens: ["fechado", "mesa"] });
  });

  test.each([
    ["outro ambiente", { ambiente: "varanda" }],
    ["outro turno", { turno: "JANTAR" as const }],
    ["outro dia", { inicio: "2026-12-11", fim: "2026-12-11" }],
    ["reserva cancelada", { status: "CANCELADA" }],
    ["quem não compareceu", { status: "NO_SHOW" }],
  ])("não há conflito com %s", (_nome, campos) => {
    expect(tipos([evento(), item({ id: "mesa", ...campos })])).toEqual([]);
  });

  test("dia todo cruza com qualquer turno", () => {
    expect(tipos([evento({ turno: "DIA_TODO" }), item({ id: "mesa", turno: "JANTAR" })])).toEqual(["2026-12-10 evento_x_reserva"]);
  });

  test("dois eventos que bloqueiam o mesmo ambiente: um alerta só", () => {
    expect(tipos([evento(), evento({ id: "outro" })])).toEqual(["2026-12-10 eventos_mesmo_ambiente"]);
  });

  test("evento que bloquearia mas está sem ambiente: aviso informativo", () => {
    const [alerta] = rodar([evento({ ambiente: null }), item({ id: "mesa" })]);
    expect(alerta).toMatchObject({ tipo: "evento_sem_ambiente", gravidade: "info", itens: ["fechado"] });
  });

  test("dia fechado x reserva ativa, em cada dia do período fechado", () => {
    const fechado = nota("DIA_FECHADO", { inicio: "2026-12-10", fim: "2026-12-11" });
    const reservas = [item({ id: "a" }), item({ id: "b", inicio: "2026-12-11T20:00", fim: "2026-12-11", turno: "JANTAR" })];
    expect(tipos([fechado, ...reservas])).toEqual(["2026-12-10 dia_fechado", "2026-12-11 dia_fechado"]);
  });

  test("dia fechado só no jantar não conflita com o almoço", () => {
    expect(tipos([nota("DIA_FECHADO", { turno: "JANTAR" }), item({ id: "a" })])).toEqual([]);
  });

  test("ambiente bloqueado x reserva só naquele ambiente", () => {
    const bloqueio = nota("BLOQUEIO_AMBIENTE", { ambiente: "salao" });
    expect(tipos([bloqueio, item({ id: "a" }), item({ id: "b", ambiente: "varanda" })])).toEqual(["2026-12-10 ambiente_bloqueado"]);
    expect(rodar([bloqueio, item({ id: "a" }), item({ id: "b", ambiente: "varanda" })])[0].itens).toEqual(["nota", "a"]);
  });

  test("bloqueio de ambiente sem ambiente informado: aviso informativo", () => {
    const [alerta] = rodar([nota("BLOQUEIO_AMBIENTE"), item({ id: "a" })]);
    expect(alerta).toMatchObject({ tipo: "bloqueio_sem_ambiente", gravidade: "info", itens: ["nota"] });
  });

  test.each(["CANCELADO", "ORCAMENTO", null])("evento fechado com status %s não ocupa o dia", (status) => {
    expect(tipos([nota("DIA_FECHADO"), item({ id: "ev", tipo: "evento_fechado", status })])).toEqual([]);
  });

  test("evento fechado aprovado conflita com o dia fechado", () => {
    expect(tipos([nota("DIA_FECHADO"), item({ id: "ev", tipo: "evento_fechado", status: "CONTRATO_ASSINADO" })])).toEqual(["2026-12-10 dia_fechado"]);
  });

  test("muitas anotações longas não travam o cálculo", () => {
    const muitas = Array.from({ length: 1500 }, (_v, i) => nota("DIA_FECHADO", { id: `n${i}`, inicio: "2026-12-01", fim: "2026-12-31" }));
    const inicio = performance.now();
    rodar(muitas);
    expect(performance.now() - inicio).toBeLessThan(2000);
  });

  test("anotação sem efeito não gera nada", () => {
    expect(tipos([nota("NENHUM"), item({ id: "a" }), painel()])).toEqual([]);
  });

  test("só entram os dias de dentro do período", () => {
    const fechado = nota("DIA_FECHADO", { inicio: "2026-11-28", fim: "2026-12-01" });
    expect(tipos([fechado, painel({ inicio: "2026-11-30", fim: "2026-11-30" }), painel({ id: "p2", inicio: "2026-12-01", fim: "2026-12-01" })]))
      .toEqual(["2026-12-01 dia_fechado_com_evento"]);
  });
});

describe("alertas", () => {
  test.each([["2026-12-10", 1], ["2026-12-09", 1], ["2026-12-08", 1], ["2026-12-07", 0], ["2026-12-11", 0]])(
    "pré-reserva vista em %s: %i alerta(s)", (hoje, quantos) => {
      expect(rodar([item({ id: "pre", status: "PRE_RESERVA" })], hoje)).toHaveLength(quantos);
    });

  test("dia fechado com evento do Painel é só informativo", () => {
    const [alerta] = rodar([nota("DIA_FECHADO"), painel()]);
    expect(alerta).toMatchObject({ tipo: "dia_fechado_com_evento", gravidade: "info", itens: ["nota", "painel"] });
  });

  test("ordena por data e, no dia, o conflito vem antes do aviso", () => {
    const lista = rodar([
      nota("DIA_FECHADO"), painel(), item({ id: "a" }),
      evento({ id: "sem", ambiente: null, inicio: "2026-12-02", fim: "2026-12-02" }),
    ]);
    expect(lista.map((a) => a.tipo)).toEqual(["evento_sem_ambiente", "dia_fechado", "dia_fechado_com_evento"]);
  });
});
