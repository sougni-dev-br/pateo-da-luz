import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, test, vi } from "vitest";

import { aparelhoPdv } from "../../../api/pdv";
import { GradeDeIdentificacao } from "../GradeDeIdentificacao";

vi.mock("../../../api/pdv", async (original) => ({
  ...(await original<typeof import("../../../api/pdv")>()),
  aparelhoPdv: { identificar: vi.fn() },
}));

const pessoas = [
  { id: "p1", nome: "Atendente A", bloqueada: false },
  { id: "p2", nome: "Atendente B", bloqueada: true },
];
const teclar = (digitos: string) => { for (const d of digitos) fireEvent.click(screen.getByRole("button", { name: d })); };

afterEach(() => vi.clearAllMocks());

describe("grade de identificação do aparelho", () => {
  test("pessoa com senha bloqueada não pode ser escolhida", () => {
    render(<GradeDeIdentificacao pessoas={pessoas} aoIdentificar={vi.fn()} />);
    expect((screen.getByRole("button", { name: /Atendente B/ }) as HTMLButtonElement).disabled).toBe(true);
  });

  test("entra sozinho ao completar 6 dígitos", async () => {
    vi.mocked(aparelhoPdv.identificar).mockResolvedValue({ operadorId: "p1", nome: "Atendente A", expiraEm: null });
    const aoIdentificar = vi.fn();
    render(<GradeDeIdentificacao pessoas={pessoas} aoIdentificar={aoIdentificar} />);
    fireEvent.click(screen.getByRole("button", { name: /Atendente A/ }));
    teclar("73018");
    expect(aparelhoPdv.identificar).not.toHaveBeenCalled();
    teclar("4");
    await waitFor(() => expect(aoIdentificar).toHaveBeenCalledWith({ operadorId: "p1", nome: "Atendente A", expiraEm: null }));
    expect(aparelhoPdv.identificar).toHaveBeenCalledWith("p1", "730184");
  });

  test("senha errada mostra o erro e apaga os dígitos", async () => {
    vi.mocked(aparelhoPdv.identificar).mockRejectedValue(new Error("Nome ou senha não conferem."));
    const aoIdentificar = vi.fn();
    render(<GradeDeIdentificacao pessoas={pessoas} aoIdentificar={aoIdentificar} />);
    fireEvent.click(screen.getByRole("button", { name: /Atendente A/ }));
    teclar("111222");
    expect(await screen.findByText("Nome ou senha não conferem.")).toBeTruthy();
    expect(screen.getByLabelText("0 de 6 dígitos digitados")).toBeTruthy();
    expect(aoIdentificar).not.toHaveBeenCalled();
  });
});
