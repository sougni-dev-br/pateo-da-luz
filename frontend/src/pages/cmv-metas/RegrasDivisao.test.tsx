import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, test, vi } from "vitest";
import type { CadastroDivisoesCmv } from "../../api/client";

const getDivisoesCmv = vi.fn();
const salvarRegraDivisaoCmv = vi.fn();
const removerRegraDivisaoCmv = vi.fn();
vi.mock("../../api/client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../api/client")>()),
  getDivisoesCmv: (...a: unknown[]) => getDivisoesCmv(...a),
  salvarRegraDivisaoCmv: (...a: unknown[]) => salvarRegraDivisaoCmv(...a),
  removerRegraDivisaoCmv: (...a: unknown[]) => removerRegraDivisaoCmv(...a),
}));

import { HideValuesProvider } from "../../design-system";
import { SessionContext, type SessionContextValue } from "../../context/SessionContext";
import { RegrasDivisao } from "./RegrasDivisao";

type Acao = "view" | "create" | "edit" | "delete";
const sessao = (permite: boolean | Acao[]) => ({
  user: null, setUser: () => undefined, hideSensitiveValues: false, toggleSensitiveValues: () => undefined,
  canAccessSection: () => true, hasPermission: (_m: string, a: Acao) => (Array.isArray(permite) ? permite.includes(a) : permite),
}) as unknown as SessionContextValue;
const arvore = (permite: boolean | Acao[], mes: string, onMudou: () => void) =>
  <SessionContext.Provider value={sessao(permite)}><HideValuesProvider><RegrasDivisao mes={mes} onMudou={onMudou} /></HideValuesProvider></SessionContext.Provider>;
const renderRegras = (permite: boolean | Acao[] = true, onMudou = vi.fn()) => render(arvore(permite, "2026-11", onMudou));

const zero = { COZINHA: 0, BUFFET: 0, PIZZARIA: 0, BAR: 0, DELIVERY: 0 };
const dados: CadastroDivisoesCmv = {
  desde: "2026-09-01",
  produtos: [
    { productId: "p1", nome: "Alcatra exemplo", compras: 1500, emPedido: 250, categoriaDre: { id: "d1", nome: "Custo de Alimentos" }, categoria: { id: "c1", nome: "CARNES E AVES" }, subcategoria: { id: "s1", nome: "BOVINAS" }, regra: null },
    { productId: "p2", nome: "Cerveja exemplo", compras: 900, emPedido: 0, categoriaDre: { id: "d2", nome: "Bebidas" }, categoria: { id: "c2", nome: "CERVEJAS" }, subcategoria: null, regra: { nivel: "CATEGORIA_DRE", cotas: { ...zero, BAR: 100 } } },
  ],
  regras: [{ id: "r1", nivel: "CATEGORIA_DRE", referenciaId: "d2", nome: "Bebidas", cotas: { ...zero, BAR: 100 } }],
};

beforeEach(() => {
  vi.clearAllMocks();
  getDivisoesCmv.mockResolvedValue(dados);
  salvarRegraDivisaoCmv.mockResolvedValue({ id: "novo" });
});

describe("RegrasDivisao", () => {
  test("lista o que está sem divisão e as regras cadastradas", async () => {
    renderRegras();
    expect(await screen.findByText(/1 de 2 produtos comprados desde 01\/09\/2026 ou em pedido/)).toBeInTheDocument();
    expect(getDivisoesCmv).toHaveBeenCalledWith("2026-11");
    // Nomes do cadastro em caixa alta aparecem em caixa normal.
    expect(screen.getByRole("button", { name: /Carnes e aves › Bovinas/ })).toBeInTheDocument();
    // A regra aparece no grupo do nível dela, com a barra e a legenda escrita.
    const nivel = screen.getByRole("region", { name: "Por categoria do DRE" });
    expect(within(nivel).getByText("Bebidas")).toBeInTheDocument();
    expect(within(nivel).getByText((_, el) => Boolean(el?.classList.contains("mt-cotas-item")) && el?.textContent === "Bar 100%")).toBeInTheDocument();
  });

  test("agrupa as regras do nível mais geral para o mais específico", async () => {
    getDivisoesCmv.mockResolvedValue({
      ...dados,
      regras: [
        { id: "r2", nivel: "SUBCATEGORIA", referenciaId: "s1", nome: "QUEIJOS", cotas: { ...zero, BUFFET: 60, PIZZARIA: 40 } },
        ...dados.regras,
      ],
    });
    renderRegras();
    const grupos = await screen.findAllByRole("region", { name: /^Por / });
    expect(grupos.map((g) => g.getAttribute("aria-label"))).toEqual(["Por categoria do DRE", "Por subcategoria"]);
    expect(within(grupos[1]).getByText("Queijos")).toBeInTheDocument();
    expect(within(grupos[1]).getByRole("button", { name: "Editar a regra de Queijos" })).toBeInTheDocument();
  });

  test("rateia a subcategoria: só salva quando soma 100 e avisa a tela para recarregar", async () => {
    const onMudou = vi.fn();
    renderRegras(true, onMudou);
    fireEvent.click(await screen.findByRole("button", { name: "Ratear a subcategoria" }));
    fireEvent.change(screen.getByLabelText("Buffet (%)"), { target: { value: "70" } });
    expect(screen.getByRole("button", { name: "Salvar regra" })).toBeDisabled();
    fireEvent.change(screen.getByLabelText("Cozinha à la carte (%)"), { target: { value: "30" } });
    fireEvent.click(screen.getByRole("button", { name: "Salvar regra" }));
    await waitFor(() => expect(salvarRegraDivisaoCmv).toHaveBeenCalledWith({ nivel: "SUBCATEGORIA", referenciaId: "s1", cotas: { ...zero, BUFFET: 70, COZINHA: 30 } }));
    await waitFor(() => expect(onMudou).toHaveBeenCalled());
  });

  test("atalho põe tudo numa divisão", async () => {
    renderRegras();
    fireEvent.click(await screen.findByRole("button", { name: "Editar a regra de Bebidas" }));
    fireEvent.click(screen.getByRole("button", { name: "Tudo em Delivery" }));
    expect(screen.getByLabelText("Delivery (%)")).toHaveValue("100");
    expect(screen.getByLabelText("Bar (%)")).toHaveValue("");
  });

  test("erro do servidor aparece no editor, perto do botão", async () => {
    salvarRegraDivisaoCmv.mockRejectedValue(new Error("O item da regra não foi encontrado no cadastro."));
    renderRegras();
    fireEvent.click(await screen.findByRole("button", { name: "Editar a regra de Bebidas" }));
    fireEvent.click(screen.getByRole("button", { name: "Salvar regra" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("não foi encontrado");
  });

  test("só com criar: dá regra ao que está sem divisão, mas não edita nem remove as existentes", async () => {
    renderRegras(["view", "create"]);
    expect(await screen.findByRole("button", { name: "Ratear a subcategoria" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Editar a regra/ })).toBeNull();
    expect(screen.queryByRole("button", { name: /Remover a regra/ })).toBeNull();
  });

  test("trocar de mês descarta a resposta atrasada do mês anterior", async () => {
    let soltarVelho: (v: CadastroDivisoesCmv) => void = () => undefined;
    getDivisoesCmv.mockImplementationOnce(() => new Promise((r) => { soltarVelho = r; }));
    const { rerender } = render(arvore(true, "2026-10", vi.fn()));
    rerender(arvore(true, "2026-11", vi.fn()));
    expect(await screen.findByText(/desde 01\/09\/2026/)).toBeInTheDocument();
    soltarVelho({ ...dados, desde: "2026-08-01" });
    await new Promise((r) => setTimeout(r, 0));
    expect(screen.queryByText(/desde 01\/08\/2026/)).toBeNull();
  });

  test("sem permissão de editar, não oferece mudar nada", async () => {
    renderRegras(false);
    await screen.findByText(/1 de 2 produtos/);
    expect(screen.queryByRole("button", { name: "Ratear a subcategoria" })).toBeNull();
    expect(screen.queryByRole("button", { name: /Editar a regra/ })).toBeNull();
  });
});
