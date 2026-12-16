// "Fui eu" fecha o aviso de senha definida por código. O aviso e o mapa de mesas tinham a mesma chave no React, e o
// aviso ficava na tela.
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { aparelhoPdv, pdv } from "../../../api/pdv";
import PdvTerminal from "../PdvTerminal";

vi.mock("../MapaDeMesas", () => ({ MapaDeMesas: () => <p>mapa de mesas</p> }));
vi.mock("../../../api/pdv", async (original) => {
  const real = await original<typeof import("../../../api/pdv")>();
  return { ...real, aparelhoPdv: { ...real.aparelhoPdv, eu: vi.fn(), pessoa: vi.fn() }, pdv: { estado: vi.fn() } };
});

beforeEach(() => localStorage.setItem("pdv_aparelho_token", `pdvap_${"c".repeat(64)}`));
afterEach(() => { localStorage.clear(); vi.clearAllMocks(); });

test("Fui eu fecha o aviso", async () => {
  const tudo = { view: true, create: true, edit: true, delete: true, approve: true, admin: true };
  vi.mocked(aparelhoPdv.eu).mockResolvedValue({
    aparelho: { id: "a1", nome: "Celular" }, terminal: { id: "t1", nome: "Caixa", modo: "PESSOAL", janelaSegundos: null },
    turnoAberto: true, ocupado: null, pessoas: [], gestores: [],
    identificacao: { operadorId: "p1", nome: "Atendente de Teste", expiraEm: null, senhaPorCodigo: { definidaEm: "2026-12-16T14:00:00Z", aparelho: "Celular" } },
  } as never);
  vi.mocked(aparelhoPdv.pessoa).mockResolvedValue({ pessoa: { id: "p1", nome: "Atendente de Teste" }, papel: null, contaDoErpId: null, permissoes: { pdv: tudo } } as never);
  vi.mocked(pdv.estado).mockResolvedValue({ turno: { id: "u1", numero: 1 }, sessao: { id: "s1" }, configuracao: null, turnosEmConferencia: [] } as never);
  render(<PdvTerminal />);
  fireEvent.click(await screen.findByRole("button", { name: "Mesa" }));
  await screen.findByText("mapa de mesas");
  fireEvent.click(screen.getByRole("button", { name: "Fui eu" }));
  await waitFor(() => expect(screen.queryByText("Sua senha foi definida por código")).not.toBeInTheDocument());
});
