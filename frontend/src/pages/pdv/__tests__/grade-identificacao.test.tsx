import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, test, vi } from "vitest";

import { aparelhoPdv } from "../../../api/pdv";
import { GradeDeIdentificacao } from "../GradeDeIdentificacao";
import { CaixaIndisponivel } from "../InicioDoAparelho";

vi.mock("../../../api/pdv", async (original) => ({
  ...(await original<typeof import("../../../api/pdv")>()),
  aparelhoPdv: { identificar: vi.fn(), usarCodigoSenha: vi.fn() },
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
    expect(screen.getByText("0 de 6 dígitos")).toBeTruthy();
    expect(aoIdentificar).not.toHaveBeenCalled();
  });

  test("A1 (f): quem tem código cadastra a senha na própria entrada e depois entra com ela", async () => {
    vi.mocked(aparelhoPdv.usarCodigoSenha).mockResolvedValue({ ok: true, nome: "Atendente C" });
    render(<GradeDeIdentificacao pessoas={[{ id: "p3", nome: "Atendente C", bloqueada: false, cadastrarSenha: true }]} aoIdentificar={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: /Atendente C/ }));
    fireEvent.change(screen.getByLabelText("Código do gestor"), { target: { value: "abcdef23" } });
    fireEvent.change(screen.getByLabelText("Nova senha"), { target: { value: "583920" } });
    fireEvent.change(screen.getByLabelText("Repita a nova senha"), { target: { value: "583921" } });
    fireEvent.click(screen.getByRole("button", { name: "Cadastrar senha" }));
    expect(await screen.findByText("As duas senhas não são iguais.")).toBeTruthy();
    expect(aparelhoPdv.usarCodigoSenha).not.toHaveBeenCalled();

    fireEvent.change(screen.getByLabelText("Repita a nova senha"), { target: { value: "583920" } });
    fireEvent.click(screen.getByRole("button", { name: "Cadastrar senha" }));
    expect(await screen.findByText("Senha cadastrada. Digite-a agora para entrar.")).toBeTruthy();
    expect(aparelhoPdv.usarCodigoSenha).toHaveBeenCalledWith("p3", "ABCD-EF23", "583920");
    expect(screen.getByText("0 de 6 dígitos")).toBeTruthy();
  });
});

describe("primeiro acesso com o caixa fechado (loja recém-instalada)", () => {
  const eu = {
    aparelho: { id: "a1", nome: "Caixa" }, terminal: { id: "t1", nome: "Caixa", modo: "PESSOAL" as const, janelaSegundos: 90 },
    turnoAberto: false, ocupado: null, identificacao: null, gestores: [],
    pessoas: [{ id: "p9", nome: "Gestora Fictícia", bloqueada: false, cadastrarSenha: true }],
  };

  test("quem tem código cadastra a senha antes de existir turno, e a tela se atualiza", async () => {
    vi.mocked(aparelhoPdv.usarCodigoSenha).mockResolvedValue({ ok: true, nome: "Gestora Fictícia" });
    const aoAtualizar = vi.fn();
    render(<CaixaIndisponivel eu={eu} aoAbrirCaixa={vi.fn()} aoAtualizar={aoAtualizar} />);
    expect(screen.getByRole("heading", { name: "Primeiro acesso" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /Gestora Fictícia/ }));
    fireEvent.change(screen.getByLabelText("Código do gestor"), { target: { value: "abcdef23" } });
    fireEvent.change(screen.getByLabelText("Nova senha"), { target: { value: "583920" } });
    fireEvent.change(screen.getByLabelText("Repita a nova senha"), { target: { value: "583920" } });
    fireEvent.click(screen.getByRole("button", { name: "Cadastrar senha" }));
    await waitFor(() => expect(aoAtualizar).toHaveBeenCalled());
    expect(aparelhoPdv.usarCodigoSenha).toHaveBeenCalledWith("p9", "ABCD-EF23", "583920");
  });

  test("sem código valendo, não há primeiro acesso", () => {
    render(<CaixaIndisponivel eu={{ ...eu, pessoas: [] }} aoAbrirCaixa={vi.fn()} aoAtualizar={vi.fn()} />);
    expect(screen.queryByRole("heading", { name: "Primeiro acesso" })).toBeNull();
  });
});
