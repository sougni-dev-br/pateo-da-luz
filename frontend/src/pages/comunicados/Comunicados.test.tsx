import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import * as api from "../../api/avisos";
import { SessionContext } from "../../context/SessionContext";
import { Comunicados } from "./Comunicados";
import { FORMULARIO_VAZIO, montarComunicado, problemaNoFormulario } from "./comunicadoForm";

vi.mock("../../api/avisos");

const preenchido = { ...FORMULARIO_VAZIO, titulo: " Título ", texto: " Texto " };

describe("formulário", () => {
  test.each([
    [{ ...preenchido, titulo: " " }, "Informe o título."],
    [{ ...preenchido, texto: "" }, "Escreva o texto."],
    [{ ...preenchido, destino: "perfis" as const }, "Escolha ao menos um perfil."],
    [{ ...preenchido, destino: "usuarios" as const }, "Escolha ao menos um usuário."],
    [{ ...preenchido, validoAte: "2020-01-01" }, "A validade precisa ser de hoje em diante."],
    [preenchido, null]
  ])("aponta o que falta (%#)", (form, problema) => {
    expect(problemaNoFormulario(form)).toBe(problema);
  });

  test("monta o envio com texto aparado, sem link vazio e validade no fim do dia", () => {
    const envio = montarComunicado({ ...preenchido, validoAte: "2030-05-10" }, "chave-123");
    expect(envio).toMatchObject({ title: "Título", body: "Texto", link: null, destino: { tipo: "todos" }, chave: "chave-123" });
    expect(new Date(envio.expiresAt!).getDate()).toBe(10);
    expect(new Date(envio.expiresAt!).getHours()).toBe(23);
  });
});

function abrir(podePublicar = true) {
  const sessao = {
    user: null, setUser: vi.fn(), hideSensitiveValues: false, toggleSensitiveValues: vi.fn(),
    canAccessSection: () => true, hasPermission: () => podePublicar
  };
  return render(
    <SessionContext.Provider value={sessao}>
      <Comunicados telas={[{ path: "/compras", label: "Compras", group: "Operação" }]} />
    </SessionContext.Provider>
  );
}

describe("tela de comunicados", () => {
  beforeEach(() => {
    vi.mocked(api.historicoDeComunicados).mockResolvedValue({
      itens: [{
        id: "c1", priority: "NORMAL", title: "Comunicado antigo", body: "Texto", link: null,
        createdAt: "2026-12-01T12:00:00.000Z", expiresAt: null, total: 4, lidos: 1
      }],
      proximoCursor: null
    });
    vi.mocked(api.publicarComunicado).mockResolvedValue({ id: "c2", destinatarios: 3 });
  });
  afterEach(() => { vi.resetAllMocks(); });

  test("mostra quantos leram", async () => {
    abrir();
    expect(await screen.findByText("1 de 4 leram")).toBeInTheDocument();
  });

  test("quem só pode ver não recebe o formulário", async () => {
    abrir(false);
    await screen.findByText("Comunicado antigo");
    expect(screen.queryByRole("button", { name: "Publicar comunicado" })).toBeNull();
  });

  test("publica só depois da confirmação e recarrega o histórico", async () => {
    abrir();
    fireEvent.change(screen.getByLabelText("Título"), { target: { value: "Reunião" } });
    fireEvent.change(screen.getByLabelText(/^Texto/), { target: { value: "Sexta às 15h" } });
    fireEvent.click(screen.getByRole("button", { name: "Publicar comunicado" }));
    expect(api.publicarComunicado).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Publicar" }));
    expect(await screen.findByText("Comunicado enviado para 3 usuário(s).")).toBeInTheDocument();
    expect(api.publicarComunicado).toHaveBeenCalledWith(expect.objectContaining({ title: "Reunião", destino: { tipo: "todos" } }));
    await waitFor(() => expect(api.historicoDeComunicados).toHaveBeenCalledTimes(2));
  });

  test("reenvio idêntico repete a chave; texto alterado ganha chave nova", async () => {
    vi.mocked(api.publicarComunicado).mockRejectedValue(new Error("resposta perdida"));
    abrir();
    fireEvent.change(screen.getByLabelText("Título"), { target: { value: "Reunião" } });
    fireEvent.change(screen.getByLabelText(/^Texto/), { target: { value: "Sexta" } });
    const enviar = async (vezes: number) => {
      fireEvent.click(await screen.findByRole("button", { name: "Publicar comunicado" }));
      fireEvent.click(screen.getByRole("button", { name: "Publicar" }));
      await waitFor(() => expect(api.publicarComunicado).toHaveBeenCalledTimes(vezes));
      await waitFor(() => expect(screen.getByRole("button", { name: "Publicar comunicado" })).toBeEnabled());
    };
    await enviar(1);
    await enviar(2);
    fireEvent.change(screen.getByLabelText(/^Texto/), { target: { value: "Sábado" } });
    await enviar(3);
    const [primeira, segunda, terceira] = vi.mocked(api.publicarComunicado).mock.calls.map(([envio]) => envio.chave);
    expect(segunda).toBe(primeira);
    expect(terceira).not.toBe(primeira);
  });

  test("recusa do servidor aparece e o texto digitado fica", async () => {
    vi.mocked(api.publicarComunicado).mockRejectedValue(new Error("Nenhum usuário ativo no destino escolhido."));
    abrir();
    fireEvent.change(screen.getByLabelText("Título"), { target: { value: "Reunião" } });
    fireEvent.change(screen.getByLabelText(/^Texto/), { target: { value: "Sexta" } });
    fireEvent.click(screen.getByRole("button", { name: "Publicar comunicado" }));
    fireEvent.click(screen.getByRole("button", { name: "Publicar" }));
    expect(await screen.findByText("Nenhum usuário ativo no destino escolhido.")).toBeInTheDocument();
    expect(screen.getByLabelText("Título")).toHaveValue("Reunião");
  });
});
