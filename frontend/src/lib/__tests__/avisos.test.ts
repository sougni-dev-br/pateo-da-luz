import { describe, expect, test } from "vitest";
import {
  destinoDoLink, linkInterno, resumoCurto, secoesComSelo, selosDaSecao, tempoRelativo, textoDoSelo, tituloDaAba
} from "../avisos";

const secoes = [
  { id: "ferias", path: "/rh/ferias", showInSidebar: true, permissionId: "payroll" },
  { id: "payroll", path: "/rh/folha", showInSidebar: true },
  { id: "radar-insumos", path: "/cardapio/radar-insumos", showInSidebar: true, permissionId: "inventory-costs" },
  { id: "delivery", path: "/financeiro/delivery", showInSidebar: true, permissionAnyOf: ["delivery-ifood", "delivery-keeta"] },
  { id: "purchases", path: "/compras", showInSidebar: true }
];

describe("tempo relativo", () => {
  const agora = new Date("2026-12-04T15:00:00-03:00");
  const ha = (segundos: number) => new Date(agora.getTime() - segundos * 1000).toISOString();

  test.each([
    [10, "agora"],
    [5 * 60, "há 5 min"],
    [2 * 3600 + 60, "há 2 h"],
    [26 * 3600, "ontem"],
    [3 * 86400, "há 3 dias"],
    [40 * 86400, "25/10/2026"],
    [-30, "agora"]
  ])("%i segundos atrás vira %s", (segundos, esperado) => {
    expect(tempoRelativo(ha(segundos), agora)).toBe(esperado);
  });
});

describe("contador", () => {
  test("zero não mostra nada e acima de 99 vira 99+", () => {
    expect(textoDoSelo(0)).toBeNull();
    expect(textoDoSelo(7)).toBe("7");
    expect(textoDoSelo(99)).toBe("99");
    expect(textoDoSelo(100)).toBe("99+");
  });

  test("título da aba", () => {
    expect(tituloDaAba(3)).toBe("(3) Pateo da Luz");
    expect(tituloDaAba(150)).toBe("(99+) Pateo da Luz");
    expect(tituloDaAba(0)).toBeNull();
  });
});

describe("links", () => {
  test.each(["//outro.site", "/\\outro.site", "https://outro.site", "javascript:alert(1)", "compras", "", null])(
    "não segue %s", (link) => expect(linkInterno(link)).toBeNull()
  );

  test("caminho do próprio sistema passa", () => {
    expect(destinoDoLink("/compras?aba=1", secoes)).toBe("/compras?aba=1");
  });

  test.each([
    ["/modulo/purchases", "/compras"],
    ["/modulo/payroll", "/rh/folha"],
    ["/modulo/inventory-costs", "/cardapio/radar-insumos"],
    ["/modulo/delivery-keeta", "/financeiro/delivery"],
    ["/modulo/nao-existe", null]
  ])("%s leva a %s", (link, destino) => {
    expect(destinoDoLink(link, secoes)).toBe(destino);
  });
});

describe("selo NOVO", () => {
  test("cada módulo marca uma única tela do menu", () => {
    expect([...secoesComSelo(["payroll", "delivery-ifood", "calendar-values"], secoes)]).toEqual(["payroll", "delivery"]);
  });

  test("o selo só sai ao abrir a tela que o mostra", () => {
    expect(selosDaSecao(secoes[1], ["payroll", "purchases"], secoes)).toEqual(["payroll"]);
    expect(selosDaSecao(secoes[0], ["payroll"], secoes)).toEqual([]);
    expect(selosDaSecao(secoes[2], ["inventory-costs"], secoes)).toEqual(["inventory-costs"]);
    expect(selosDaSecao(secoes[3], ["delivery-keeta"], secoes)).toEqual(["delivery-keeta"]);
    expect(selosDaSecao(secoes[4], ["payroll"], secoes)).toEqual([]);
  });
});

test("resumo corta texto longo numa palavra inteira", () => {
  expect(resumoCurto("curto")).toBe("curto");
  const resumo = resumoCurto("palavra ".repeat(60));
  expect(resumo.length).toBeLessThanOrEqual(141);
  expect(resumo.endsWith("palavra…")).toBe(true);
});
