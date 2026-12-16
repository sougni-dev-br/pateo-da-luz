// Lote 8: no aparelho, abrir o caixa e a sangria ganham valores de um toque e o teclado grande; o ERP fica como era.
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, test, vi } from "vitest";

import { pdv, type CaixasDoTurno as Lista } from "../../../api/pdv";
import { CaixasDoTurno, Movimento } from "../CaixasDoTurno";

vi.mock("../../../api/pdv", async (original) => ({
  ...(await original<typeof import("../../../api/pdv")>()),
  pdv: { movimento: vi.fn(), abrirMeuCaixa: vi.fn() },
}));

const caixa = { id: "cx1", turnoId: "t1", modo: "POR_PESSOA", nome: "Bruno Exemplo", responsavelId: "p2", fundoTroco: "100.00", status: "ABERTO", meu: false, conferencia: null };
const lista = { turno: { id: "t1", modoCaixa: "POR_PESSOA", status: "ABERTO" }, podeConferir: true, caixas: [caixa] } as unknown as Lista;

beforeEach(() => {
  vi.mocked(pdv.movimento).mockReset().mockResolvedValue({});
  vi.mocked(pdv.abrirMeuCaixa).mockReset().mockResolvedValue(caixa as never);
});

describe("sangria no aparelho", () => {
  const sangria = (noAparelho: boolean) => render(<Movimento turnoId="t1" caixas={lista} aoSalvar={vi.fn()} noAparelho={noAparelho} />);

  test("valor e motivo de um toque; o botão diz o que vai acontecer e só então registra", async () => {
    sangria(true);
    fireEvent.click(screen.getByRole("button", { name: "R$ 200" }));
    fireEvent.click(screen.getByRole("button", { name: "Depósito no cofre" }));
    expect(pdv.movimento).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: /^Registrar sangria de R\$\s200,00$/ }));
    await waitFor(() => expect(pdv.movimento).toHaveBeenCalledTimes(1));
    expect(vi.mocked(pdv.movimento).mock.calls[0].slice(1)).toEqual(["t1", "SANGRIA", "200.00", "Depósito no cofre", "cx1"]);
  });

  test("o teclado grande preenche o valor e o suprimento troca os motivos", () => {
    sangria(true);
    fireEvent.click(screen.getByLabelText(/Suprimento/));
    expect(screen.getByRole("button", { name: "Reforço de troco" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "7" }));
    fireEvent.click(screen.getByRole("button", { name: "5" }));
    expect(screen.getByRole("button", { name: /^Registrar suprimento de R\$\s75,00$/ })).toBeInTheDocument();
  });

  test("fora do aparelho (ERP) nada muda", () => {
    sangria(false);
    expect(screen.queryByRole("group", { name: /Teclado/ })).toBeNull();
    expect(screen.queryByRole("group", { name: "Motivos rápidos" })).toBeNull();
    expect(screen.getByRole("button", { name: "Registrar" })).toBeInTheDocument();
  });
});

describe("abrir o meu caixa no aparelho", () => {
  test("fundo de um toque abre com o valor escolhido", async () => {
    render(<CaixasDoTurno lista={{ ...lista, caixas: [] }} euId="p1" podeEntregar pedeSenha aoMudar={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: "R$ 100" }));
    fireEvent.click(screen.getByRole("button", { name: "Abrir o meu caixa" }));
    await waitFor(() => expect(pdv.abrirMeuCaixa).toHaveBeenCalledWith("t1", "100.00"));
  });
});
