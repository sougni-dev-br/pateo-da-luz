import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import * as api from "../../../../api/client";
import { ControleHorasExtras, prazoDoCredito } from "../ControleHorasExtras";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const pessoa = (extra: Partial<api.LinhaControleHoras>): api.LinhaControleHoras => ({
  employeeId: "1", nome: "Ana Exemplo", clt: true, situacao: "CONFERE", motivos: [],
  ponto: { fechado: true, extraMin: 600, noturnoMin: 0 }, lista: { fechada: true, extraMin: 600, noturnoMin: 0 },
  extrato: { extraMin: 600, noturnoMin: 0 }, aguardaExtrato: false, banco: null, ...extra,
});

describe("prazoDoCredito", () => {
  const hoje = new Date(2027, 2, 1);
  it("separa vencido, perto de vencer e em dia", () => {
    expect(prazoDoCredito("2027-02-28", hoje)).toBe("vencido");
    expect(prazoDoCredito("2027-04-30", hoje)).toBe("perto");
    expect(prazoDoCredito("2027-09-30", hoje)).toBe("ok");
  });
});

describe("ControleHorasExtras", () => {
  it("mostra a diferença primeiro, com o motivo", async () => {
    vi.spyOn(api, "getControleHorasExtras").mockResolvedValue({
      year: 2026, month: 10, haExtratoDoMes: true, semVinculo: [],
      pessoas: [
        pessoa({}),
        pessoa({ employeeId: "2", nome: "Bia Exemplo", situacao: "DIVERGE", motivos: ["Extrato da folha: hora extra 9:00, esperado 10:00."] }),
      ],
    });
    render(<ControleHorasExtras year={2026} month={10} />);
    expect(await screen.findByText("Extrato da folha: hora extra 9:00, esperado 10:00.")).toBeTruthy();
    expect(screen.getAllByRole("rowheader")[0].textContent).toContain("Bia Exemplo");
    expect(screen.getByText("20:00")).toBeTruthy();
  });

  it("mostra a recusa de quem não pode ver os extratos", async () => {
    vi.spyOn(api, "getControleHorasExtras").mockRejectedValue(new Error("só quem pode ver Funcionários tem acesso."));
    render(<ControleHorasExtras year={2026} month={10} />);
    expect((await screen.findByRole("alert")).textContent).toContain("só quem pode ver Funcionários");
  });
});
