import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { beforeEach, describe, expect, test, vi } from "vitest";

const sessao = vi.hoisted(() => ({ user: { id: "u1", role: "GESTAO_COMPLETA", modulePermissions: {} as Record<string, unknown> } }));
vi.mock("../../../context/SessionContext", () => ({ useSession: () => sessao }));
vi.mock("../../../api/reservations", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../api/reservations")>()),
  getOpcoesDeReserva: vi.fn(),
  buscarClientePeloTelefone: vi.fn(),
  criarReserva: vi.fn(),
}));

import { ApiError } from "../../../api/client";
import { buscarClientePeloTelefone, criarReserva, getOpcoesDeReserva } from "../../../api/reservations";
import { NovaReserva } from "../NovaReserva";
import { opcoes } from "./fixtures";

const tudo = { view: true, create: true, edit: true, delete: false, approve: false, admin: false };

function Destino() {
  const { pathname, search, state } = useLocation();
  return <p data-testid="destino">{pathname}{search} {JSON.stringify(state)}</p>;
}

const abrir = (endereco = "/reservas/nova?data=2026-12-10") => render(
  <MemoryRouter initialEntries={[endereco]}>
    <Routes>
      <Route path="/reservas/nova" element={<NovaReserva />} />
      <Route path="/reservas/agenda" element={<Destino />} />
    </Routes>
  </MemoryRouter>,
);
const preencher = (rotulo: string | RegExp, valor: string) => fireEvent.change(screen.getByLabelText(rotulo), { target: { value: valor } });
async function informarTelefone(valor = "(11) 90000-0001") {
  await screen.findByRole("button", { name: "Salvar reserva" });
  preencher("Telefone", valor);
  fireEvent.blur(screen.getByLabelText("Telefone"));
}
const salvar = () => fireEvent.click(screen.getByRole("button", { name: "Salvar reserva" }));

beforeEach(() => {
  vi.clearAllMocks();
  sessao.user.modulePermissions = { reservations: tudo };
  vi.mocked(getOpcoesDeReserva).mockResolvedValue(opcoes());
  vi.mocked(buscarClientePeloTelefone).mockResolvedValue({ phone: "+5511900000001", customer: null });
  vi.mocked(criarReserva).mockResolvedValue({ id: "r9", code: "RES-2026-000009", date: "2026-12-10" });
});

describe("Cadastro rápido de reserva", () => {
  test("sem permissão de criar, explica em vez de mostrar o formulário", () => {
    sessao.user.modulePermissions = { reservations: { ...tudo, create: false, edit: false } };
    abrir();
    expect(screen.getByText(/não tem permissão para registrar reservas/i)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Salvar reserva" })).not.toBeInTheDocument();
    expect(getOpcoesDeReserva).not.toHaveBeenCalled();
  });

  test("erro ao carregar mostra a mensagem e deixa tentar de novo", async () => {
    vi.mocked(getOpcoesDeReserva).mockRejectedValueOnce(new Error("Servidor fora do ar."));
    abrir();
    expect(await screen.findByText("Servidor fora do ar.")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Tentar de novo" }));
    expect(await screen.findByRole("button", { name: "Salvar reserva" })).toBeInTheDocument();
  });

  test("cliente novo: telefone, nome, tipo e pessoas bastam", async () => {
    abrir();
    await informarTelefone();
    await waitFor(() => expect(buscarClientePeloTelefone).toHaveBeenCalledWith("(11) 90000-0001"));
    expect(await screen.findByText(/Telefone novo/)).toBeInTheDocument();
    preencher("Nome do cliente", "Cliente Novo");
    fireEvent.click(screen.getByRole("radio", { name: "Aniversário" }));
    expect(screen.getByRole("radio", { name: "Jantar" })).toBeChecked();
    fireEvent.click(screen.getByRole("button", { name: "Mais adultos" }));
    salvar();
    await screen.findByTestId("destino");
    expect(criarReserva).toHaveBeenCalledWith({
      clientRequestId: expect.stringMatching(/^[A-Za-z0-9-]{8,64}$/),
      customer: { phone: "(11) 90000-0001", name: "Cliente Novo", isWhatsapp: true, sourceId: null },
      typeId: "t2", date: "2026-12-10", shift: "JANTAR", adults: 3, childrenPaid: 0, childrenFree: 0,
      arrivalTime: null, areaId: null, channel: null, notes: null,
    });
    expect(screen.getByTestId("destino")).toHaveTextContent("/reservas/agenda?data=2026-12-10");
    expect(screen.getByTestId("destino")).toHaveTextContent("RES-2026-000009");
  });

  test("cliente já cadastrado: mostra o nome e envia só a identificação", async () => {
    vi.mocked(buscarClientePeloTelefone).mockResolvedValue({ phone: "+5511900000001", customer: { id: "c1", name: "Cliente Antigo", isWhatsapp: true } });
    abrir();
    await informarTelefone();
    expect(await screen.findByText("Cliente Antigo")).toBeInTheDocument();
    expect(screen.queryByLabelText("Nome do cliente")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("radio", { name: "Mesa" }));
    salvar();
    await screen.findByTestId("destino");
    const enviado = vi.mocked(criarReserva).mock.calls[0][0];
    expect(enviado.customerId).toBe("c1");
    expect(enviado.customer).toBeUndefined();
  });

  test("trocar o telefone descarta o cliente encontrado antes", async () => {
    vi.mocked(buscarClientePeloTelefone).mockResolvedValueOnce({ phone: "+5511900000001", customer: { id: "c1", name: "Cliente Antigo", isWhatsapp: true } });
    abrir();
    await informarTelefone();
    await screen.findByText("Cliente Antigo");
    preencher("Telefone", "(11) 90000-0002");
    expect(screen.queryByText("Cliente Antigo")).not.toBeInTheDocument();
    expect(screen.getByLabelText("Nome do cliente")).toBeInTheDocument();
  });

  test("falta de tipo, nome ou pessoas avisa sem enviar", async () => {
    abrir();
    await informarTelefone();
    await screen.findByText(/Telefone novo/);
    salvar();
    expect(screen.getByRole("alert")).toHaveTextContent("Informe o nome do cliente.");
    preencher("Nome do cliente", "Cliente Novo");
    salvar();
    expect(screen.getByRole("alert")).toHaveTextContent("Escolha o tipo de reserva.");
    fireEvent.click(screen.getByRole("radio", { name: "Mesa" }));
    preencher("Adultos", "0");
    salvar();
    expect(screen.getByRole("alert")).toHaveTextContent("pelo menos 1 pessoa");
    expect(criarReserva).not.toHaveBeenCalled();
  });

  test("telefone incompleto não consulta nem envia", async () => {
    abrir();
    await informarTelefone("(11) 900");
    salvar();
    expect(screen.getByRole("alert")).toHaveTextContent("Informe o telefone completo");
    expect(buscarClientePeloTelefone).not.toHaveBeenCalled();
    expect(criarReserva).not.toHaveBeenCalled();
  });

  test("toque duplo grava uma vez só", async () => {
    vi.mocked(criarReserva).mockImplementation(() => new Promise(() => undefined));
    abrir();
    await informarTelefone();
    await screen.findByText(/Telefone novo/);
    preencher("Nome do cliente", "Cliente Novo");
    fireEvent.click(screen.getByRole("radio", { name: "Mesa" }));
    const formulario = screen.getByRole("button", { name: "Salvar reserva" }).closest("form")!;
    fireEvent.submit(formulario);
    fireEvent.submit(formulario);
    expect(criarReserva).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("button", { name: "Salvando…" })).toBeDisabled();
  });

  test("falha ao salvar mantém o preenchimento e reenvia com o mesmo identificador", async () => {
    vi.mocked(criarReserva).mockRejectedValueOnce(new Error("Não foi possível conectar ao servidor."));
    abrir();
    await informarTelefone();
    await screen.findByText(/Telefone novo/);
    preencher("Nome do cliente", "Cliente Novo");
    fireEvent.click(screen.getByRole("radio", { name: "Mesa" }));
    salvar();
    expect(await screen.findByText("Não foi possível conectar ao servidor.")).toBeInTheDocument();
    expect(screen.getByLabelText("Nome do cliente")).toHaveValue("Cliente Novo");
    salvar();
    await screen.findByTestId("destino");
    const [primeiro, segundo] = vi.mocked(criarReserva).mock.calls;
    expect(segundo[0].clientRequestId).toBe(primeiro[0].clientRequestId);
  });

  test("se a consulta do telefone falhar, o cadastro continua possível", async () => {
    vi.mocked(buscarClientePeloTelefone).mockRejectedValue(new Error("Muitas consultas. Aguarde."));
    abrir();
    await informarTelefone();
    expect(await screen.findByText(/Muitas consultas/)).toBeInTheDocument();
    expect(screen.getByLabelText("Nome do cliente")).toBeInTheDocument();
  });

  test("detalhes opcionais vão junto quando preenchidos", async () => {
    abrir("/reservas/nova?data=2026-12-10&turno=ALMOCO");
    await informarTelefone();
    await screen.findByText(/Telefone novo/);
    preencher("Nome do cliente", "Cliente Novo");
    preencher("Como conheceu", "o1");
    fireEvent.click(screen.getByRole("radio", { name: "Aniversário" }));
    // Turno escolhido na agenda não é trocado pelo padrão do tipo.
    expect(screen.getByRole("radio", { name: "Almoço" })).toBeChecked();
    preencher("Horário de chegada", "12:15");
    preencher("Ambiente", "a1");
    preencher("Canal do contato", "WHATSAPP");
    preencher("Observação", "  Levar cadeira extra  ");
    salvar();
    await screen.findByTestId("destino");
    expect(vi.mocked(criarReserva).mock.calls[0][0]).toMatchObject({
      shift: "ALMOCO", arrivalTime: "12:15", areaId: "a1", channel: "WHATSAPP", notes: "Levar cadeira extra",
      customer: { sourceId: "o1" },
    });
  });

  async function preencherClienteNovo() {
    await informarTelefone();
    await screen.findByText(/Telefone novo/);
    preencher("Nome do cliente", "Cliente Novo");
    fireEvent.click(screen.getByRole("radio", { name: "Mesa" }));
  }

  test("reserva já salva com outros dados: leva à agenda do dia do envio que ficou sem resposta", async () => {
    vi.mocked(criarReserva)
      .mockRejectedValueOnce(new Error("Não foi possível conectar ao servidor."))
      .mockRejectedValueOnce(new ApiError("Este formulário já salvou a reserva RES-2026-000009 com outros dados.", 409));
    abrir();
    await preencherClienteNovo();
    salvar();
    await screen.findByText("Não foi possível conectar ao servidor.");
    preencher("Data", "2026-12-20");
    salvar();
    expect(await screen.findByRole("link", { name: "Ver a agenda de 10/12/2026" })).toHaveAttribute("href", "/reservas/agenda?data=2026-12-10");
  });

  test("voltar com o formulário preenchido pede confirmação", async () => {
    const confirmar = vi.spyOn(window, "confirm").mockReturnValue(false);
    abrir();
    await preencherClienteNovo();
    fireEvent.click(screen.getByRole("link", { name: "Voltar à agenda" }));
    expect(confirmar).toHaveBeenCalled();
    expect(screen.queryByTestId("destino")).not.toBeInTheDocument();
    confirmar.mockReturnValue(true);
    fireEvent.click(screen.getByRole("link", { name: "Voltar à agenda" }));
    expect(screen.getByTestId("destino")).toBeInTheDocument();
    confirmar.mockRestore();
  });

  test("data que já passou é avisada", async () => {
    abrir("/reservas/nova?data=2020-01-01");
    expect(await screen.findByText(/Esta data já passou/)).toBeInTheDocument();
  });

  test("salvar durante a consulta do telefone diz que está consultando", async () => {
    vi.mocked(buscarClientePeloTelefone).mockImplementation(() => new Promise(() => undefined));
    abrir();
    await informarTelefone();
    salvar();
    expect(screen.getByRole("alert")).toHaveTextContent("Ainda estou consultando o telefone");
  });

  test("número recusado pelo servidor não promete que dá para continuar", async () => {
    vi.mocked(buscarClientePeloTelefone).mockRejectedValue(new ApiError("Telefone inválido.", 400));
    abrir();
    await informarTelefone();
    expect(await screen.findByText("Telefone inválido.")).toBeInTheDocument();
    expect(screen.queryByText(/Você pode continuar/)).not.toBeInTheDocument();
  });

  test("contador ignora o que não é número", async () => {
    abrir();
    await screen.findByRole("button", { name: "Salvar reserva" });
    preencher("Adultos", "1a2");
    expect(screen.getByLabelText("Adultos")).toHaveValue("12");
  });

  test("sem tipo ativo, diz onde cadastrar", async () => {
    vi.mocked(getOpcoesDeReserva).mockResolvedValue(opcoes({ types: [] }));
    abrir();
    expect(await screen.findByText(/Nenhum tipo de reserva ativo/)).toBeInTheDocument();
  });
});
