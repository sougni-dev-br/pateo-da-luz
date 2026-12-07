import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

const sessao = vi.hoisted(() => ({ user: { id: "u1", role: "GESTAO_COMPLETA", modulePermissions: {} as Record<string, unknown> } }));
vi.mock("../../../../context/SessionContext", () => ({ useSession: () => sessao }));
vi.mock("../../../../api/customers", () => ({
  getOpcoesDeCliente: vi.fn(), buscarClientes: vi.fn(), getCliente: vi.fn(), getAtividadeDoCliente: vi.fn(),
  criarCliente: vi.fn(), editarCliente: vi.fn(), registrarConsentimento: vi.fn(), anonimizarCliente: vi.fn(),
}));

import { ApiError } from "../../../../api/client";
import {
  anonimizarCliente, criarCliente, editarCliente, getAtividadeDoCliente, getCliente, getOpcoesDeCliente, registrarConsentimento,
} from "../../../../api/customers";
import { atividade, completo, opcoes, soVer, tudo } from "./fixtures";
import { abrir } from "./montar";

const botao = (name: string | RegExp) => screen.getByRole("button", { name });
const semBotao = (name: string | RegExp) => expect(screen.queryByRole("button", { name })).not.toBeInTheDocument();
const campo = (rotulo: string | RegExp) => screen.getByLabelText(rotulo);
const mudar = (rotulo: string | RegExp, value: string) => fireEvent.change(campo(rotulo), { target: { value } });
const regiao = (name: string) => screen.getByRole("region", { name });
const abrirFicha = async () => { abrir("/reservas/clientes/c1"); await screen.findByRole("heading", { level: 1, name: "Cliente Teste" }); };

beforeEach(() => {
  vi.clearAllMocks();
  sessao.user.modulePermissions = { customers: tudo, reservations: tudo };
  vi.mocked(getOpcoesDeCliente).mockResolvedValue(opcoes());
  vi.mocked(getCliente).mockResolvedValue(completo());
  vi.mocked(getAtividadeDoCliente).mockResolvedValue(atividade());
});
afterEach(() => { vi.restoreAllMocks(); });

describe("Ficha do cliente: leitura", () => {
  test("mostra os dados, o WhatsApp, os números e o histórico com link para a reserva", async () => {
    await abrirFicha();
    const dados = regiao("Dados do cliente");
    for (const texto of ["(11) 90000-0001", "contato@exemplo.com", "09/12", "Prefere a varanda", "Indicação"]) expect(dados).toHaveTextContent(texto);
    expect(screen.getByRole("link", { name: "Abrir WhatsApp" })).toHaveAttribute("href", "https://wa.me/5511900000001");
    const historico = await screen.findByRole("region", { name: "Visitas e consumo" });
    await waitFor(() => expect(historico).toHaveTextContent(/R\$\s*480,00/));
    expect(historico).toHaveTextContent("20/11/2026");
    expect(within(historico).getByRole("link", { name: "RES-2026-000001" })).toHaveAttribute("href", "/reservas/r1");
  });

  test("sem acesso a Reservas, explica e não pede o histórico", async () => {
    sessao.user.modulePermissions = { customers: tudo };
    await abrirFicha();
    expect(regiao("Visitas e consumo")).toHaveTextContent(/acesso a Reservas/);
    expect(getAtividadeDoCliente).not.toHaveBeenCalled();
  });

  test("quem só vê não recebe botões de mudança", async () => {
    sessao.user.modulePermissions = { customers: soVer };
    await abrirFicha();
    semBotao("Editar cliente");
    semBotao("Registrar aceite");
    semBotao("Anonimizar cliente");
  });

  test("falha ao abrir mostra o motivo", async () => {
    vi.mocked(getCliente).mockRejectedValue(new Error("Cliente não encontrado."));
    abrir("/reservas/clientes/c1");
    expect(await screen.findByRole("alert")).toHaveTextContent("Cliente não encontrado.");
  });

  test("sem permissão, não pede a ficha", () => {
    sessao.user.modulePermissions = {};
    abrir("/reservas/clientes/c1");
    expect(screen.getByText(/não tem permissão para ver clientes/)).toBeInTheDocument();
    expect(getCliente).not.toHaveBeenCalled();
  });

  test("voltar à lista devolve a busca que estava em uso", async () => {
    abrir({ pathname: "/reservas/clientes/c1", state: { voltar: { search: "?mes=12", q: "teste", tag: "" } } });
    await screen.findByRole("heading", { level: 1, name: "Cliente Teste" });
    expect(screen.getByRole("link", { name: "Voltar à lista" })).toHaveAttribute("href", "/reservas/clientes?mes=12");
  });
});

describe("Ficha do cliente: edição", () => {
  test("envia a ficha inteira com a versão lida e mostra o que foi gravado, sem depender de reler", async () => {
    vi.mocked(editarCliente).mockResolvedValue(completo({ city: "Outra Cidade", updatedAt: "2026-12-02T15:00:00.000Z" }));
    await abrirFicha();
    fireEvent.click(botao("Editar cliente"));
    await screen.findByRole("form", { name: "Editar cliente" });
    expect(botao("Salvar alterações")).toBeDisabled();
    mudar("Cidade", "Outra Cidade");
    fireEvent.click(botao("Salvar alterações"));
    await screen.findByText("Cliente atualizado.");
    expect(editarCliente).toHaveBeenCalledWith("c1", expect.objectContaining({ city: "Outra Cidade", updatedAt: "2026-12-01T15:00:00.000Z" }));
    expect(regiao("Dados do cliente")).toHaveTextContent("Outra Cidade");
    expect(getCliente).toHaveBeenCalledTimes(1);
    fireEvent.click(botao("Editar cliente"));
    mudar("Bairro", "Centro");
    fireEvent.click(botao("Salvar alterações"));
    await waitFor(() => expect(editarCliente).toHaveBeenLastCalledWith("c1", expect.objectContaining({ updatedAt: "2026-12-02T15:00:00.000Z" })));
  });

  test("tela desatualizada oferece carregar a versão atual", async () => {
    vi.mocked(editarCliente).mockRejectedValue(new ApiError("A ficha mudou.", 409, { stale: true }));
    await abrirFicha();
    fireEvent.click(botao("Editar cliente"));
    await screen.findByRole("form", { name: "Editar cliente" });
    mudar("Cidade", "Outra Cidade");
    fireEvent.click(botao("Salvar alterações"));
    expect(await screen.findByRole("alert")).toHaveTextContent("A ficha mudou.");
    vi.mocked(getCliente).mockResolvedValue(completo({ city: "Cidade Nova", updatedAt: "2026-12-02T15:00:00.000Z" }));
    fireEvent.click(botao("Carregar a versão atual"));
    await waitFor(() => expect(campo("Cidade")).toHaveValue("Cidade Nova"));
  });

  test("telefone de outro cliente mostra o atalho para a ficha dele", async () => {
    vi.mocked(editarCliente).mockRejectedValue(new ApiError("Já existe um cliente com este telefone.", 409, { existing: { id: "c9", name: "Cliente Antigo" } }));
    await abrirFicha();
    fireEvent.click(botao("Editar cliente"));
    await screen.findByRole("form", { name: "Editar cliente" });
    mudar("Telefone", "11 90000-0002");
    fireEvent.click(botao("Salvar alterações"));
    const atalho = await screen.findByRole("link", { name: "Abrir a ficha de Cliente Antigo" });
    expect(atalho).toHaveAttribute("href", "/reservas/clientes/c9");
    semBotao("Carregar a versão atual");
    const confirmar = vi.spyOn(window, "confirm").mockReturnValue(false);
    fireEvent.click(atalho);
    expect(confirmar).toHaveBeenCalled();
    expect(screen.getByTestId("endereco").textContent).toBe("/reservas/clientes/c1");
  });

  test("fechar com alteração pede confirmação", async () => {
    const confirmar = vi.spyOn(window, "confirm").mockReturnValue(false);
    await abrirFicha();
    fireEvent.click(botao("Editar cliente"));
    await screen.findByRole("form", { name: "Editar cliente" });
    mudar("Cidade", "Outra");
    fireEvent.click(botao("Fechar sem salvar"));
    expect(confirmar).toHaveBeenCalled();
    expect(campo("Cidade")).toHaveValue("Outra");
  });

  test("não envia com nome vazio", async () => {
    await abrirFicha();
    fireEvent.click(botao("Editar cliente"));
    await screen.findByRole("form", { name: "Editar cliente" });
    mudar("Nome", "");
    fireEvent.click(botao("Salvar alterações"));
    expect(await screen.findByRole("alert")).toHaveTextContent(/nome/i);
    expect(editarCliente).not.toHaveBeenCalled();
  });
});

describe("Ficha do cliente: consentimento", () => {
  test("só registra o aceite depois de escolher o canal", async () => {
    vi.mocked(registrarConsentimento).mockResolvedValue(completo({
      marketingConsent: true, consentLog: [{ granted: true, channel: "WHATSAPP", userName: "Operador Um", createdAt: "2026-12-04T15:00:00.000Z" }],
    }));
    await abrirFicha();
    const secao = regiao("Consentimento para divulgação");
    expect(secao).toHaveTextContent("Não autorizou");
    expect(botao("Registrar aceite")).toBeDisabled();
    mudar("Canal em que o cliente respondeu", "WHATSAPP");
    fireEvent.click(botao("Registrar aceite"));
    await waitFor(() => expect(secao).toHaveTextContent("Autorizou"));
    expect(registrarConsentimento).toHaveBeenCalledWith("c1", { granted: true, channel: "WHATSAPP" });
    expect(secao).toHaveTextContent("Operador Um");
    expect(botao("Registrar retirada do aceite")).toBeDisabled();
  });
});

describe("Ficha do cliente: anonimização", () => {
  const anonimizado = () => completo({ name: "Cliente anonimizado", phone: null, email: null, notes: null, anonymizedAt: "2026-12-04T15:00:00.000Z", tags: [], city: null });

  test("exige marcar que não tem volta", async () => {
    vi.mocked(anonimizarCliente).mockResolvedValue(anonimizado());
    await abrirFicha();
    fireEvent.click(botao("Anonimizar cliente"));
    expect(botao("Anonimizar definitivamente")).toBeDisabled();
    fireEvent.click(campo("Entendo que não tem volta"));
    fireEvent.click(botao("Anonimizar definitivamente"));
    await screen.findByRole("heading", { level: 1, name: "Cliente anonimizado" });
    expect(anonimizarCliente).toHaveBeenCalledWith("c1");
    semBotao("Editar cliente");
    semBotao("Anonimizar cliente");
    expect(screen.getByText(/foi anonimizado em 04\/12\/2026/)).toBeInTheDocument();
  });

  test("se outra pessoa já anonimizou, a ficha é relida e os dados antigos saem da tela", async () => {
    vi.mocked(anonimizarCliente).mockRejectedValue(new ApiError("Este cliente já foi anonimizado.", 409));
    await abrirFicha();
    vi.mocked(getCliente).mockResolvedValue(anonimizado());
    fireEvent.click(botao("Anonimizar cliente"));
    fireEvent.click(campo("Entendo que não tem volta"));
    fireEvent.click(botao("Anonimizar definitivamente"));
    await screen.findByRole("heading", { level: 1, name: "Cliente anonimizado" });
    expect(screen.queryByText("(11) 90000-0001")).not.toBeInTheDocument();
  });

  test("a data segue o fuso do restaurante", async () => {
    vi.mocked(getCliente).mockResolvedValue(completo({ createdAt: "2026-11-02T01:00:00.000Z" }));
    await abrirFicha();
    expect(regiao("Dados do cliente")).toHaveTextContent("01/11/2026");
  });

  test("recusa do servidor fica à vista", async () => {
    vi.mocked(anonimizarCliente).mockRejectedValue(new ApiError("Este cliente tem reserva em aberto.", 409));
    await abrirFicha();
    fireEvent.click(botao("Anonimizar cliente"));
    fireEvent.click(campo("Entendo que não tem volta"));
    fireEvent.click(botao("Anonimizar definitivamente"));
    expect(await screen.findByRole("alert")).toHaveTextContent("reserva em aberto");
  });

  test("editar sem ser administrador não libera anonimizar", async () => {
    sessao.user.modulePermissions = { customers: { ...tudo, admin: false } };
    await abrirFicha();
    expect(botao("Editar cliente")).toBeInTheDocument();
    semBotao("Anonimizar cliente");
  });
});

describe("Novo cliente", () => {
  const preencher = () => { mudar("Nome", "Cliente Novo"); mudar("Telefone", "11 90000-0003"); };

  test("cadastra e abre a ficha", async () => {
    vi.mocked(criarCliente).mockResolvedValue(completo({ id: "c1" }));
    abrir("/reservas/clientes/novo");
    await screen.findByRole("form", { name: "Novo cliente" });
    preencher();
    fireEvent.click(botao("Cadastrar cliente"));
    await waitFor(() => expect(screen.getByTestId("endereco").textContent).toBe("/reservas/clientes/c1"));
    expect(criarCliente).toHaveBeenCalledWith(expect.objectContaining({ name: "Cliente Novo", marketingConsent: false, consentChannel: null }));
  });

  test("aceite sem canal não é enviado", async () => {
    abrir("/reservas/clientes/novo");
    await screen.findByRole("form", { name: "Novo cliente" });
    preencher();
    fireEvent.click(campo("O cliente autorizou receber divulgação"));
    fireEvent.click(botao("Cadastrar cliente"));
    expect(await screen.findByRole("alert")).toHaveTextContent(/canal/i);
    expect(criarCliente).not.toHaveBeenCalled();
  });

  test("sem permissão de criar, explica", () => {
    sessao.user.modulePermissions = { customers: soVer };
    abrir("/reservas/clientes/novo");
    expect(screen.getByText(/não tem permissão para cadastrar/)).toBeInTheDocument();
  });
});
