import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import type { CalendarBoard, CalendarItem } from "../../../api/client";

// Acabamentos vistos em produção. Dados fictícios (repositório público).
vi.mock("../../../api/client", () => ({ getCalendarCategories: vi.fn(), saveCalendarCategory: vi.fn() }));

import { getCalendarCategories } from "../../../api/client";
import { Categorias } from "../cadastros/Categorias";
import { Ficha } from "../ConteudoDoDia";
import { Quadro } from "../lousa/Quadro";

const itemDaLousa = (titulo: string) => ({ origem: "eventos" as const, titulo, inicio: "2026-12-08", fim: "2026-12-08", diaInteiro: true, turno: "DIA_TODO" as const, cor: "#0E7090", status: null, prioridade: null });
const lousa = (visao: "semana" | "mes", quantos: number) => ({
  visao, inicio: "2026-12-06", fim: "2026-12-12", hoje: "2026-12-06", porte: [],
  itens: Array.from({ length: quantos }, (_, n) => itemDaLousa(`Feira Exemplo de Nome Bem Comprido ${n + 1} · dia 2 de 3`)),
}) as unknown as CalendarBoard;
const linhasDoTitulo = () => screen.getByRole("region", { name: /^8 de dezembro/ }).style.getPropertyValue("--linhas-do-titulo");

describe("lousa da semana", () => {
  test.each([1, 4, 9])("com folga na célula, o nome usa até 8 linhas (%i itens no dia)", (quantos) => {
    render(<Quadro dados={lousa("semana", quantos)} />);
    expect(linhasDoTitulo()).toBe("8");
  });

  test("no mês o nome continua em uma linha só, sem a medida da semana", () => {
    render(<Quadro dados={lousa("mes", 1)} />);
    expect(linhasDoTitulo()).toBe("");
  });
});

describe("lousa da semana em tela baixa", () => {
  afterEach(() => vi.restoreAllMocks());
  // O jsdom não mede: a célula "estoura" enquanto o nome pode usar mais de `cabeCom` linhas.
  const alturas = (cabeCom: number) => {
    vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(100);
    vi.spyOn(HTMLElement.prototype, "scrollHeight", "get").mockImplementation(function (this: HTMLElement) {
      return Number(this.style.getPropertyValue("--linhas-do-titulo")) <= cabeCom ? 100 : 300;
    });
  };

  test("reduz só o necessário: para na primeira medida em que tudo cabe", () => {
    alturas(3);
    render(<Quadro dados={lousa("semana", 6)} />);
    expect(linhasDoTitulo()).toBe("3");
    expect(screen.queryByText(/^\+\d+$/)).toBeNull();
  });

  test("encurta os nomes antes de esconder um item", () => {
    alturas(2);
    render(<Quadro dados={lousa("semana", 2)} />);
    expect(linhasDoTitulo()).toBe("2");
    expect(screen.getAllByText(/Feira Exemplo de Nome Bem Comprido [12] /).length).toBeGreaterThanOrEqual(2);
    expect(screen.queryByText(/^\+\d+$/)).toBeNull();
  });

  test("se nem com 2 linhas couber, aí sim mostra o +N", () => {
    alturas(0);
    render(<Quadro dados={lousa("semana", 2)} />);
    expect(linhasDoTitulo()).toBe("2");
    expect(screen.getAllByText("+2").length).toBeGreaterThan(0);
  });
});

describe("link para a origem", () => {
  const item: CalendarItem = { ...itemDaLousa("Feira Exemplo"), id: "eventos:e1", linkOrigem: "/operacao/eventos?data=2026-12-08" } as unknown as CalendarItem;

  test("o nome da tela fica num trecho que a coluna estreita pode esconder, sem perder o nome acessível", () => {
    render(<MemoryRouter><ul><Ficha item={item} data="2026-12-08" aoAbrirAnotacao={vi.fn()} /></ul></MemoryRouter>);
    const link = screen.getByRole("link", { name: "Abrir no Painel de eventos: Feira Exemplo" });
    expect(link.querySelector(".cal-onde")?.textContent).toBe(" no Painel de eventos");
    expect(link.textContent?.trim()).toBe("Abrir no Painel de eventos");
  });
});

describe("lista de categorias", () => {
  const categoria = { id: "c1", name: "Lembrete", color: "#2F5F98", icon: "bell", effect: "NENHUM", isActive: true, sortOrder: 10 };
  beforeEach(() => vi.mocked(getCalendarCategories).mockResolvedValue({
    categorias: [categoria, { ...categoria, id: "c2", name: "Obra", effect: "DIA_FECHADO", isActive: false }],
  } as never));

  test("diz a que o texto se refere", async () => {
    render(<Categorias saida={{} as never} />);
    expect(await screen.findByText("Sem efeito no dia")).toBeInTheDocument();
    expect(screen.getByText("Efeito no dia: Casa fechada · Inativa")).toBeInTheDocument();
    expect(screen.queryByText("Nenhum")).toBeNull();
  });
});
