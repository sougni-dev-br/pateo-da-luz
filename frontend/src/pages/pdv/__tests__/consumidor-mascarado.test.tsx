import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, test, vi } from "vitest";

import { pdv, type EstadoPdv, type Pedido } from "../../../api/pdv";
import { DialogosDaConta } from "../DialogosDaConta";

vi.mock("../../../api/pdv", async (original) => ({
  ...(await original<typeof import("../../../api/pdv")>()),
  pdv: { consumidor: vi.fn(async (id: string) => ({ ...pedidoCom(null), id })) },
}));

// Só os campos que o diálogo usa; o resto do pedido não importa aqui.
function pedidoCom(final: string | null): Pedido {
  return {
    id: "p1", consumidorFinal: final, consumidorTipo: final ? "CPF" : null, itens: [], pagamentos: [],
    totais: { subtotal: "0.00", taxaServico: "0.00", desconto: "0.00", acrescimo: "0.00", total: "0.00" },
  } as unknown as Pedido;
}

function abrir(pedido: Pedido) {
  const aoFechar = vi.fn();
  render(
    <DialogosDaConta dialogo={{ tipo: "consumidor" }} configuracao={{} as EstadoPdv["configuracao"]} pedido={pedido}
      aoFechar={aoFechar} aoAtualizar={vi.fn()} pedirAutorizacao={vi.fn()} />,
  );
  return { aoFechar };
}

describe("CPF/CNPJ na nota: a tela só conhece o final", () => {
  test("com documento informado, o campo abre vazio e mostra só os dois últimos dígitos", () => {
    abrir(pedidoCom("25"));
    expect((screen.getByRole("textbox", { name: /CPF ou CNPJ/ }) as HTMLInputElement).value).toBe("");
    expect(screen.getByText(/Na nota: CPF final 25/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Tirar" })).toBeTruthy();
  });

  test("sem documento, não há o que tirar", () => {
    abrir(pedidoCom(null));
    expect(screen.queryByRole("button", { name: "Tirar" })).toBeNull();
    expect(screen.queryByText(/Na nota:/)).toBeNull();
  });

  test("tirar manda nulo e trocar manda só os dígitos", async () => {
    const { aoFechar } = abrir(pedidoCom("25"));
    fireEvent.click(screen.getByRole("button", { name: "Tirar" }));
    await waitFor(() => expect(pdv.consumidor).toHaveBeenCalledWith("p1", null));
    fireEvent.change(screen.getByRole("textbox", { name: /CPF ou CNPJ/ }), { target: { value: "111.444.777-35" } });
    fireEvent.click(screen.getByRole("button", { name: "Salvar" }));
    await waitFor(() => expect(pdv.consumidor).toHaveBeenCalledWith("p1", "11144477735"));
    await waitFor(() => expect(aoFechar).toHaveBeenCalled());
  });
});
