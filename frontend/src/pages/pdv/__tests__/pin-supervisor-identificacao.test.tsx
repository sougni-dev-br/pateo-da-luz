import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";

import { pdv } from "../../../api/pdv";
import { PinDeSupervisor, type PedidoDeAutorizacao } from "../PinDeSupervisor";

vi.mock("../../../api/pdv", async (original) => ({ ...(await original<typeof import("../../../api/pdv")>()), pdv: { supervisores: vi.fn() } }));
afterEach(() => vi.clearAllMocks());

const pedido: PedidoDeAutorizacao = { titulo: "Cancelar o cupom 10", resumo: "Teste", pedeMotivo: true, executar: vi.fn() };

test("sai da frente enquanto o aparelho pede identificação e volta com o que foi digitado", async () => {
  vi.mocked(pdv.supervisores).mockResolvedValue([{ id: "s1", nome: "Gerente de Teste" }]);
  const tela = render(<PinDeSupervisor pedido={pedido} aoFechar={() => {}} />);
  fireEvent.change(await screen.findByLabelText(/Motivo/), { target: { value: "cliente desistiu" } });

  tela.rerender(<PinDeSupervisor pedido={pedido} aoFechar={() => {}} oculto />);
  expect(screen.queryByRole("dialog")).toBeNull();

  tela.rerender(<PinDeSupervisor pedido={pedido} aoFechar={() => {}} />);
  expect(await screen.findByLabelText(/Motivo/)).toHaveValue("cliente desistiu");
});

test("se a lista falhou porque a identificação venceu, tenta de novo ao voltar", async () => {
  vi.mocked(pdv.supervisores).mockRejectedValueOnce(new Error("Toque no seu nome")).mockResolvedValue([{ id: "s1", nome: "Gerente de Teste" }]);
  const tela = render(<PinDeSupervisor pedido={pedido} aoFechar={() => {}} />);
  expect(await screen.findByText("Toque no seu nome")).toBeInTheDocument();
  tela.rerender(<PinDeSupervisor pedido={pedido} aoFechar={() => {}} oculto />);
  tela.rerender(<PinDeSupervisor pedido={pedido} aoFechar={() => {}} />);
  expect(await screen.findByLabelText(/Motivo/)).toBeInTheDocument();
  await waitFor(() => expect(screen.queryByText("Toque no seu nome")).toBeNull());
});

test("a senha digitada é apagada quando o diálogo sai da frente", async () => {
  vi.mocked(pdv.supervisores).mockResolvedValue([{ id: "s1", nome: "Gerente de Teste" }]);
  const tela = render(<PinDeSupervisor pedido={pedido} aoFechar={() => {}} />);
  for (const d of ["1", "2", "3"]) fireEvent.click(await screen.findByRole("button", { name: d }));
  expect(screen.getByRole("status", { name: "3 de 6 dígitos digitados" })).toBeInTheDocument();

  tela.rerender(<PinDeSupervisor pedido={pedido} aoFechar={() => {}} oculto />);
  tela.rerender(<PinDeSupervisor pedido={pedido} aoFechar={() => {}} />);
  expect(await screen.findByRole("status", { name: "0 de 6 dígitos digitados" })).toBeInTheDocument();
});
