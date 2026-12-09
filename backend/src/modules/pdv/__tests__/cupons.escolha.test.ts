import { describe, expect, test, vi } from "vitest";

vi.mock("../../../config/database.js", () => ({ prisma: {} }));

const { cupomPorConta } = await import("../cupons.service.js");

type Estado = "AUTORIZADA" | "CANCELADA" | "REJEITADA" | "ENVIADA";
const nota = (id: string, estado: Estado, parteId: string | null = null, canceladaEm: Date | null = null) => ({ id, pedidoId: "p1", parteId, estado, canceladaEm });

// As notas chegam da mais nova para a mais velha, como na consulta.
describe("Caixa › Cupons: qual nota representa a conta", () => {
  test("recusada depois da autorizada: vale a autorizada", () => {
    expect(cupomPorConta([nota("b", "REJEITADA"), nota("a", "AUTORIZADA")]).map((n) => n.id)).toEqual(["a"]);
  });

  test("cancelada por fora e reemitida ainda pendente: vale a nova, para o caixa ver que falta nota", () => {
    expect(cupomPorConta([nota("y", "ENVIADA"), nota("x", "CANCELADA")]).map((n) => n.id)).toEqual(["y"]);
  });

  test("cancelada e reemitida recusada: vale a recusada", () => {
    expect(cupomPorConta([nota("y", "REJEITADA"), nota("x", "CANCELADA")]).map((n) => [n.id, n.estado])).toEqual([["y", "REJEITADA"]]);
  });

  test("cancelada e reemitida autorizada: vale a autorizada", () => {
    expect(cupomPorConta([nota("y", "AUTORIZADA"), nota("x", "CANCELADA")]).map((n) => n.id)).toEqual(["y"]);
  });

  test("cada parte da conta dividida tem o seu cupom", () => {
    const escolhidas = cupomPorConta([nota("c", "AUTORIZADA", "parte2"), nota("b", "REJEITADA", "parte1"), nota("a", "AUTORIZADA", "parte1")]);
    expect(escolhidas.map((n) => n.id).sort()).toEqual(["a", "c"]);
  });

  test("cancelada pelo PDV (a conta foi junto) vale sobre a recusada mais antiga; a autorizada continua valendo mais", () => {
    const noPdv = new Date();
    expect(cupomPorConta([nota("y", "REJEITADA"), nota("x", "CANCELADA", null, noPdv)]).map((n) => n.id)).toEqual(["x"]);
    expect(cupomPorConta([nota("x", "CANCELADA", null, noPdv), nota("w", "REJEITADA")]).map((n) => n.id)).toEqual(["x"]);
    expect(cupomPorConta([nota("y", "AUTORIZADA"), nota("x", "CANCELADA", null, noPdv)]).map((n) => n.id)).toEqual(["y"]);
  });
});
