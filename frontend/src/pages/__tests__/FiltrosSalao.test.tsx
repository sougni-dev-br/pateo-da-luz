import { render } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import css from "../FaturamentoSalao.css?raw";
import { FiltrosSalao } from "../faturamento-salao/FiltrosSalao";
import type { Filtro } from "../faturamento-salao/logica";

const filtro: Filtro = { competencia: "2026-11", preset: "custom", dateStart: "2026-11-01", dateEnd: "2026-11-30", dias: "fds", turno: "all", comparar: false };

describe("FiltrosSalao no celular", () => {
  const celular = css.slice(css.indexOf("@media (max-width: 720px)"));

  it("as listas pedem largura para o texto escolhido e quebram a linha quando não cabem", () => {
    const { container } = render(<FiltrosSalao filtro={filtro} now={new Date(2026, 11, 5)} onChange={vi.fn()} />);
    expect(container.querySelectorAll(".fatsalao-filtros > .ds-select")).toHaveLength(3);
    expect(celular).toMatch(/\.fatsalao-filtros > \.ds-select\s*\{\s*flex-basis:\s*240px/);
  });

  it("as datas do período personalizado continuam pedindo meia linha cada", () => {
    const { container } = render(<FiltrosSalao filtro={filtro} now={new Date(2026, 11, 5)} onChange={vi.fn()} />);
    expect(container.querySelectorAll(".fatsalao-filtros > .ds-text-field")).toHaveLength(2);
    expect(celular).toMatch(/\.fatsalao-filtros > \.ds-text-field\s*\{\s*flex-basis:\s*calc\(50% - 6px\)/);
  });
});
