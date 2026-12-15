// Quem pode abrir o turno e quem confirma depois: a decisão é pura (sem banco), a loja escolhe a regra.
import { describe, expect, test } from "vitest";

import { decidirAbertura, decidirConfirmacao } from "../abertura.regra.js";

const atendente = { podeAbrir: true, eGestor: false };
const gestor = { podeAbrir: true, eGestor: true };
const semPermissao = { podeAbrir: false, eGestor: false };

describe("decidirAbertura", () => {
  test("o padrão da loja (só o gestor) não deixa o atendente abrir", () => {
    const r = decidirAbertura("GESTOR", atendente);
    expect(r).toEqual({ ok: false, status: 403, motivo: "Nesta loja só o gestor abre o turno. Chame o gestor." });
  });

  test("atendente com permissão abre sozinho, e a regra fica registrada", () => {
    expect(decidirAbertura("ATENDENTE", atendente)).toEqual({ ok: true, regra: "ATENDENTE", precisaConfirmar: false });
  });

  test("atendente abre e o turno nasce provisório, esperando a confirmação do gestor", () => {
    expect(decidirAbertura("ATENDENTE_CONFIRMA", atendente)).toEqual({ ok: true, regra: "ATENDENTE_CONFIRMA", precisaConfirmar: true });
  });

  test("quem não tem a permissão de abrir é recusado em qualquer regra", () => {
    for (const regra of ["GESTOR", "ATENDENTE", "ATENDENTE_CONFIRMA"] as const) {
      expect(decidirAbertura(regra, semPermissao)).toMatchObject({ ok: false, status: 403 });
    }
  });

  test("gestor que abre pelo atendimento não precisa de confirmação: a abertura já é a do gestor", () => {
    for (const regra of ["GESTOR", "ATENDENTE", "ATENDENTE_CONFIRMA"] as const) {
      expect(decidirAbertura(regra, gestor)).toEqual({ ok: true, regra: "GESTOR", precisaConfirmar: false });
    }
  });
});

describe("decidirConfirmacao", () => {
  const provisorio = { regra: "ATENDENTE_CONFIRMA" as const, confirmadoEm: null, abertoPorId: "p1", status: "ABERTO" as const };

  test("outro gestor com permissão de conferir confirma o turno provisório", () => {
    expect(decidirConfirmacao(provisorio, { id: "g1", podeConferir: true })).toEqual({ ok: true });
  });

  test("quem abriu não confirma o próprio turno", () => {
    expect(decidirConfirmacao(provisorio, { id: "p1", podeConferir: true })).toEqual({ ok: false, status: 403, motivo: "Quem abriu o turno não o confirma: chame outra pessoa que confere caixa." });
  });

  test("sem a permissão de conferir caixa, não confirma", () => {
    expect(decidirConfirmacao(provisorio, { id: "g1", podeConferir: false })).toMatchObject({ ok: false, status: 403 });
  });

  test("turno que não é provisório ou já confirmado não tem o que confirmar", () => {
    expect(decidirConfirmacao({ ...provisorio, regra: "GESTOR" }, { id: "g1", podeConferir: true })).toMatchObject({ ok: false, status: 409 });
    expect(decidirConfirmacao({ ...provisorio, confirmadoEm: new Date() }, { id: "g1", podeConferir: true })).toMatchObject({ ok: false, status: 409 });
  });

  test("turno já fechado não se confirma", () => {
    expect(decidirConfirmacao({ ...provisorio, status: "FECHADO" }, { id: "g1", podeConferir: true })).toMatchObject({ ok: false, status: 409 });
  });
});
