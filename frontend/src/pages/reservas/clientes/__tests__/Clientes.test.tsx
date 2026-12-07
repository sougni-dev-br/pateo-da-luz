import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, test, vi } from "vitest";

const sessao = vi.hoisted(() => ({ user: { id: "u1", role: "GESTAO_COMPLETA", modulePermissions: {} as Record<string, unknown> } }));
vi.mock("../../../../context/SessionContext", () => ({ useSession: () => sessao }));
vi.mock("../../../../api/customers", () => ({
  getOpcoesDeCliente: vi.fn(), buscarClientes: vi.fn(), getCliente: vi.fn(), getAtividadeDoCliente: vi.fn(),
  criarCliente: vi.fn(), editarCliente: vi.fn(), registrarConsentimento: vi.fn(), anonimizarCliente: vi.fn(),
}));

import { buscarClientes, getOpcoesDeCliente } from "../../../../api/customers";
import { daLista, opcoes, pagina, soVer, tudo } from "./fixtures";
import { abrir } from "./montar";

const ultimaBusca = () => vi.mocked(buscarClientes).mock.lastCall![0];
const tabela = () => screen.findByRole("table", { name: "Clientes" });

beforeEach(() => {
  vi.clearAllMocks();
  sessao.user.modulePermissions = { customers: tudo, reservations: tudo };
  vi.mocked(getOpcoesDeCliente).mockResolvedValue(opcoes());
  vi.mocked(buscarClientes).mockResolvedValue(pagina());
});

describe("Lista de clientes", () => {
  test("mostra os clientes com telefone, aniversário e consentimento", async () => {
    abrir("/reservas/clientes");
    const t = await tabela();
    for (const texto of ["Cliente Teste", "(11) 90000-0001", "09/12", "Indicação", "vip", "Aceita"]) expect(t).toHaveTextContent(texto);
    expect(within(t).getByRole("link", { name: "Cliente Teste" })).toHaveAttribute("href", "/reservas/clientes/c1");
    expect(screen.getByRole("link", { name: "Novo cliente" })).toHaveAttribute("href", "/reservas/clientes/novo");
  });

  test("no cartão do celular o nome vem antes do telefone", async () => {
    abrir("/reservas/clientes");
    await tabela();
    const [cartao] = within(screen.getByLabelText("Clientes em cartões")).getAllByRole("listitem", { hidden: true });
    expect(cartao.textContent!.indexOf("Cliente Teste")).toBe(0);
    expect(cartao).toHaveTextContent("(11) 90000-0001");
  });

  test("a busca por texto vai no corpo do pedido e não aparece no endereço", async () => {
    abrir("/reservas/clientes");
    await tabela();
    const campo = screen.getByLabelText("Nome, empresa ou telefone");
    fireEvent.change(campo, { target: { value: "90000" } });
    fireEvent.submit(campo.closest("form")!);
    await waitFor(() => expect(ultimaBusca()).toMatchObject({ q: "90000", page: 1 }));
    expect(screen.getByTestId("endereco").textContent).toBe("/reservas/clientes");
  });

  test("o Enter envia a busca: o formulário tem botão de envio", async () => {
    abrir("/reservas/clientes");
    await tabela();
    expect(screen.getByRole("search").querySelector('button[type="submit"]')).not.toBeNull();
  });

  test("apagar o único filtro não fecha o painel que está em uso", async () => {
    abrir({ pathname: "/reservas/clientes", state: { q: "", tag: "vip" } });
    await tabela();
    const painel = screen.getByText("Mais filtros").closest("details")!;
    expect(painel.open).toBe(true);
    fireEvent.change(screen.getByLabelText("Tag"), { target: { value: "" } });
    await waitFor(() => expect(ultimaBusca()).toEqual({ page: 1, pageSize: 30 }));
    expect(painel.open).toBe(true);
  });

  test("a paginação continua na tela enquanto a próxima página carrega", async () => {
    vi.mocked(buscarClientes).mockResolvedValueOnce(pagina({ total: 70 })).mockReturnValue(new Promise(() => {}));
    abrir("/reservas/clientes");
    await tabela();
    fireEvent.click(screen.getByRole("button", { name: "Próxima" }));
    await waitFor(() => expect(ultimaBusca()).toMatchObject({ page: 2 }));
    expect(screen.getByText("Página 2 de 3")).toBeInTheDocument();
  });

  test("os filtros escolhidos vão para o endereço e para o pedido, voltando à página 1", async () => {
    vi.mocked(buscarClientes).mockResolvedValue(pagina({ total: 70, page: 2 }));
    abrir("/reservas/clientes?pagina=2");
    await tabela();
    fireEvent.change(screen.getByLabelText("Recebe divulgação"), { target: { value: "sim" } });
    await waitFor(() => expect(ultimaBusca()).toMatchObject({ consent: true, page: 1 }));
    expect(screen.getByTestId("endereco").textContent).toBe("/reservas/clientes?aceite=sim");
  });

  test("pagina de 30 em 30", async () => {
    vi.mocked(buscarClientes).mockResolvedValue(pagina({ total: 70 }));
    abrir("/reservas/clientes");
    await tabela();
    expect(screen.getByText("Página 1 de 3")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Anterior" })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Próxima" }));
    await waitFor(() => expect(ultimaBusca()).toMatchObject({ page: 2 }));
  });

  test("sem resultado, diz se é por causa dos filtros", async () => {
    vi.mocked(buscarClientes).mockResolvedValue(pagina({ total: 0, items: [] }));
    abrir("/reservas/clientes?mes=1");
    expect(await screen.findByText("Nenhum cliente com estes filtros.")).toBeInTheDocument();
  });

  test("falha na busca aparece, sem parecer lista vazia", async () => {
    vi.mocked(buscarClientes).mockRejectedValue(new Error("Servidor fora do ar"));
    abrir("/reservas/clientes");
    expect(await screen.findByRole("alert")).toHaveTextContent("Servidor fora do ar");
    expect(screen.queryByText(/Nenhum cliente/)).not.toBeInTheDocument();
  });

  test("sem permissão, explica em vez de listar", () => {
    sessao.user.modulePermissions = {};
    abrir("/reservas/clientes");
    expect(screen.getByText(/não tem permissão para ver clientes/)).toBeInTheDocument();
    expect(buscarClientes).not.toHaveBeenCalled();
  });

  test("sem acesso a Reservas, não oferece os filtros de visitas e diz por quê", async () => {
    sessao.user.modulePermissions = { customers: soVer };
    abrir("/reservas/clientes?inativo=90");
    await tabela();
    expect(screen.queryByLabelText("Sem vir há")).not.toBeInTheDocument();
    expect(screen.getByText(/precisam de acesso a Reservas/)).toBeInTheDocument();
    expect(ultimaBusca()).toEqual({ page: 1, pageSize: 30 });
    expect(screen.queryByText(/com estes filtros/)).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Novo cliente" })).not.toBeInTheDocument();
  });

  test("cliente sem telefone não quebra a lista", async () => {
    vi.mocked(buscarClientes).mockResolvedValue(pagina({ items: [daLista({ phone: null, birthDay: null, birthMonth: null, source: null, tags: [] })] }));
    abrir("/reservas/clientes");
    expect(await tabela()).toHaveTextContent("Cliente Teste");
  });
});
