import { render } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import css from "../FaturamentoSalao.css?raw";
import { FiltrosSalao } from "../faturamento-salao/FiltrosSalao";
import type { Filtro } from "../faturamento-salao/logica";

const filtro: Filtro = { competencia: "2026-11", preset: "custom", dateStart: "2026-11-01", dateEnd: "2026-11-30", dias: "fds", turno: "all", comparar: false };

function renderizar() {
  return render(<FiltrosSalao filtro={filtro} now={new Date(2026, 11, 5)} onChange={vi.fn()} />);
}

describe("FiltrosSalao: largura das listas e das datas", () => {
  const inicioCelular = css.indexOf("@media (max-width: 720px)");
  const desktop = css.slice(0, inicioCelular);
  const celular = css.slice(inicioCelular);

  it("as listas pedem 240 px e podem crescer até 280 px, o bastante para 'Fim de semana (sex a dom)'", () => {
    const { container } = renderizar();
    expect(container.querySelectorAll(".fatsalao-filtros > .ds-select")).toHaveLength(3);
    expect(desktop).toMatch(/\.fatsalao-filtros > \.ds-select\s*\{\s*flex:\s*1 1 240px;\s*max-width:\s*280px/);
  });

  it("no celular a lista cresce sem teto e só divide a linha quando cabem 240 px de cada", () => {
    expect(celular).toMatch(/\.fatsalao-filtros > \.ds-select\s*\{\s*max-width:\s*none/);
    expect(celular).not.toMatch(/\.fatsalao-filtros > \.ds-select\s*\{[^}]*flex-basis:\s*calc/);
  });

  it("o Período ocupa a primeira linha sozinho, para De e Até ficarem lado a lado na linha de baixo", () => {
    const { container } = renderizar();
    const filtros = container.querySelector(".fatsalao-filtros");
    expect(filtros?.firstElementChild?.classList.contains("ds-select")).toBe(true);
    expect(celular).toMatch(/\.fatsalao-filtros > \.ds-select:first-child\s*\{\s*flex-basis:\s*100%/);
  });

  it("as datas do período personalizado continuam pedindo meia linha cada", () => {
    const { container } = renderizar();
    expect(container.querySelectorAll(".fatsalao-filtros > .ds-text-field")).toHaveLength(2);
    expect(celular).toMatch(/\.fatsalao-filtros > \.ds-text-field\s*\{\s*flex-basis:\s*calc\(50% - 6px\)/);
  });
});
