import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, test, vi } from "vitest";

import { FORMAS, pdv, type CaixaDoTurno, type CaixasDoTurno as Lista } from "../../../api/pdv";
import { CaixasDoTurno } from "../CaixasDoTurno";

vi.mock("../../../api/pdv", async (original) => ({
  ...(await original<typeof import("../../../api/pdv")>()),
  pdv: { entregarCaixa: vi.fn(async () => ({})), conferirCaixa: vi.fn(async () => ({})), abrirMeuCaixa: vi.fn(async () => ({})) },
}));

const caixa = (): CaixaDoTurno => ({
  id: "cx1", turnoId: "t1", modo: "FIXO", nome: "Caixa principal", pontoCaixaId: "p1", responsavelId: "u-abriu", responsavel: "Pessoa A",
  fundoTroco: "100.00", status: "ABERTO", abertoEm: "2026-12-07T12:00:00.000Z", entregueEm: null, entreguePorId: null, entreguePor: null,
  conferidoEm: null, conferidoPorId: null, conferidoPor: null, justificativaDiferenca: null, observacao: null, legado: false, meu: false, conferencia: null,
});
const lista: Lista = { turno: { id: "t1", modoCaixa: "FIXO", status: "EM_CONFERENCIA" }, podeConferir: false, caixas: [caixa()] };

afterEach(() => { cleanup(); vi.clearAllMocks(); });

const abrir = (noAparelho: boolean) => {
  render(<CaixasDoTurno lista={lista} euId="u-caixa" podeEntregar pedeSenha={noAparelho} aoMudar={() => undefined} />);
  fireEvent.click(screen.getByRole("button", { name: "Contar e entregar" }));
};

describe("contagem do caixa com o teclado grande (aparelho)", () => {
  test("fora do aparelho não há teclado na tela", () => {
    abrir(false);
    expect(screen.queryByRole("group", { name: /^Teclado:/ })).toBeNull();
  });

  test("o teclado preenche o dinheiro; Próxima forma passa para a seguinte e a vírgula vale", () => {
    abrir(true);
    const teclado = screen.getByRole("group", { name: "Teclado: valor de Dinheiro" });
    ["2", "4", "0", ",", "5"].forEach((t) => fireEvent.click(within(teclado).getByRole("button", { name: t })));
    expect(screen.getByLabelText("Dinheiro (R$)")).toHaveValue("240,5");
    fireEvent.click(within(teclado).getByRole("button", { name: "Próxima forma" }));
    expect(screen.getByLabelText("Dinheiro (R$)")).not.toHaveFocus();
    expect(document.activeElement).toBe(screen.getAllByRole("textbox")[1]);
  });

  test("apagar e limpar mexem só na forma em foco; o campo aceita o teclado físico (sem teclado nativo)", () => {
    abrir(true);
    const campo = screen.getByLabelText("Dinheiro (R$)");
    expect(campo).toHaveAttribute("inputmode", "none");
    const teclado = screen.getByRole("group", { name: "Teclado: valor de Dinheiro" });
    ["1", "2", "3"].forEach((t) => fireEvent.click(within(teclado).getByRole("button", { name: t })));
    fireEvent.click(within(teclado).getByRole("button", { name: /Apagar/ }));
    expect(campo).toHaveValue("12");
    fireEvent.click(within(teclado).getByRole("button", { name: "Limpar" }));
    expect(campo).toHaveValue("");
  });

  test("na última forma o OK conclui a contagem e pede a confirmação da entrega, sem teclado", async () => {
    abrir(true);
    const teclado = () => screen.getByRole("group", { name: /^Teclado:/ });
    fireEvent.click(within(teclado()).getByRole("button", { name: "9" }));
    const campos = screen.getAllByRole("textbox");
    fireEvent.focus(campos[FORMAS.length - 1]);
    fireEvent.click(within(teclado()).getByRole("button", { name: "Concluir contagem" }));
    expect(await screen.findByText(/não recebe mais pagamentos/)).toBeTruthy();
    expect(screen.queryByRole("group", { name: /^Teclado:/ })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Sim, entregar o caixa" }));
    await waitFor(() => expect(pdv.entregarCaixa).toHaveBeenCalledWith("cx1", [{ forma: "DINHEIRO", contado: "9.00" }], undefined));
  });
});
