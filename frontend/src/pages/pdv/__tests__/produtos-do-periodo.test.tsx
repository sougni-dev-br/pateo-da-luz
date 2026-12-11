// A tela de Produtos no visual do Shine PDV (docs/design/shine-pdv/relatorios).
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import { produtosDoPeriodo, type ProdutosDoPdv } from "../../../api/pdvRelatorios";
import { Produtos } from "../relatorios/Produtos";

vi.mock("../../../api/pdvRelatorios", () => ({ produtosDoPeriodo: vi.fn() }));
vi.mock("../useAoVivo", () => ({ useAoVivo: vi.fn() }));

const item = (id: string, nome: string, quantidade: string, valor: string | null, parte: number | null, unidade: "UN" | "KG" = "UN") => ({ id, nome, quantidade, valor, parte, unidade });
const buffet = item("b", "Buffet por quilo", "12.5", "800.00", 0.8, "KG");
const suco = item("s", "Suco de maçã", "40", "200.00", 0.2);
const produtos = (outro: Partial<ProdutosDoPdv> = {}): ProdutosDoPdv => ({
  periodo: { de: "2026-01-01", ate: "2026-01-08" }, hoje: "2026-01-08", loja: "Restaurante Exemplo", turnoAberto: null, valoresOcultos: false, caixaAbertoDesde: null,
  total: "1000.00",
  produtos: [{ ...buffet, grupo: "Buffet" }, { ...suco, grupo: "Bebidas" }],
  grupos: [{ id: "g1", nome: "Buffet", valor: "800.00", parte: 0.8, produtos: [buffet] }, { id: "g2", nome: "Bebidas", valor: "200.00", parte: 0.2, produtos: [suco] }],
  quaseNaoVendem: { desde: "2025-12-10", produtos: [
    { id: "l", nome: "Licor da casa", grupo: "Bebidas", unidade: "UN", quantidade: "0", novo: false },
    { id: "t", nome: "Torta", grupo: "Doces", unidade: "UN", quantidade: "2", novo: true },
  ] },
  ...outro,
});
const texto = (nome: string) => screen.getByRole("region", { name: nome }).textContent!.replace(/\s/g, " ");

beforeEach(() => { vi.mocked(produtosDoPeriodo).mockResolvedValue(produtos()); });
afterEach(() => { cleanup(); vi.clearAllMocks(); });

describe("produtos", () => {
  test("mostra o top, os grupos e o que quase não vende", async () => {
    render(<Produtos aoVoltar={() => {}} />);
    await screen.findByRole("region", { name: "Top 10" });
    expect(texto("Top 10")).toContain("1. Buffet por quiloR$ 800,0012,5 kg · Buffet");
    expect(texto("Por grupo")).toContain("80% das vendas · 1 produto");
    expect(texto("Quase não vendem")).toContain("Licor da casanenhuma venda");
    expect(texto("Quase não vendem")).toContain("Tortanovo2 un");
    fireEvent.click(screen.getByRole("button", { name: "Por quantidade" }));
    expect(texto("Top 10")).toContain("1. Suco de maçã40 unR$ 200,00 · Bebidas");
  });

  test("a busca ignora acento", async () => {
    render(<Produtos aoVoltar={() => {}} />);
    await screen.findByRole("region", { name: "Todos os produtos" });
    fireEvent.change(screen.getByLabelText("Procurar produto"), { target: { value: "maca" } });
    expect(texto("Todos os produtos")).toContain("Suco de maçã");
    expect(texto("Todos os produtos")).not.toContain("Buffet por quilo");
  });

  test("com os valores escondidos ficam as quantidades", async () => {
    const semValor = (p: typeof buffet) => ({ ...p, valor: null, parte: null });
    vi.mocked(produtosDoPeriodo).mockResolvedValue(produtos({
      valoresOcultos: true, caixaAbertoDesde: "2026-01-08", total: null,
      produtos: [{ ...semValor(suco), grupo: "Bebidas" }, { ...semValor(buffet), grupo: "Buffet" }],
      grupos: [{ id: "g2", nome: "Bebidas", valor: null, parte: null, produtos: [semValor(suco)] }],
    }));
    render(<Produtos aoVoltar={() => {}} />);
    await screen.findByRole("region", { name: "Top 10" });
    expect(screen.queryByRole("button", { name: "Por valor" })).toBeNull();
    expect(texto("Top 10")).toContain("1. Suco de maçã40 unBebidas");
    expect(texto("Por grupo")).toContain("Bebidas—1 produto");
    expect(screen.getByRole("button", { name: "Ver até 07/01" })).toBeTruthy();
  });
});
