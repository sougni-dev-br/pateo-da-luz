import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, test, vi } from "vitest";
import { ApiError } from "../../api/client";
import { SessionContext, type SessionContextValue } from "../../context/SessionContext";
import { Users } from "../Users";

const getUsers = vi.fn();
const saveUser = vi.fn();
const unlockUser = vi.fn();
const killUserSession = vi.fn();
const resetUserPassword = vi.fn();
const setUserStatus = vi.fn();
const updateUserPermissions = vi.fn();
const getMenuPermissions = vi.fn(async () => ({ menus: [], accessLevels: [], actions: [], rolePermissions: {}, roleModulePermissions: {} }));
vi.mock("../../api/client", async () => {
  const real = await vi.importActual<typeof import("../../api/client")>("../../api/client");
  return {
    ...real,
    getUsers: () => getUsers(),
    getMenuPermissions: () => getMenuPermissions(),
    saveUser: (...args: unknown[]) => saveUser(...args),
    unlockUser: (...args: unknown[]) => unlockUser(...args),
    killUserSession: (...args: unknown[]) => killUserSession(...args),
    resetUserPassword: (...args: unknown[]) => resetUserPassword(...args),
    setUserStatus: (...args: unknown[]) => setUserStatus(...args),
    updateUserPermissions: (...args: unknown[]) => updateUserPermissions(...args),
    getActiveSessions: async () => [],
  };
});

const base = { role: "ESTOQUISTA", isActive: true, mustChangePassword: false, lastLoginAt: null, modulePermissions: {}, lockedUntil: null, activeSession: null, accessProblem: null };
const emUmaHora = () => new Date(Date.now() + 3_600_000).toISOString();
const haUmaHora = () => new Date(Date.now() - 3_600_000).toISOString();
const pessoa = (id: string, name: string, extra: object = {}) => ({ ...base, id, name, email: `${id}@exemplo.local`, ...extra });

function abrir(role: "ADMIN" | "GESTAO_COMPLETA" = "ADMIN", administra = true) {
  const sessao = {
    user: { id: "eu", name: "Quem Opera", email: "eu@exemplo.local", role },
    hasPermission: (_menu: string, acao: string) => administra || acao === "view",
    canAccessSection: () => true,
  } as unknown as SessionContextValue;
  return render(<SessionContext.Provider value={sessao}><Users /></SessionContext.Provider>);
}

const comUsuarios = (...rows: object[]) => getUsers.mockResolvedValue(rows);
const comUsuario = (extra: object = {}) => comUsuarios(pessoa("u1", "Pessoa Modelo", extra));
const quadro = async () => within(await screen.findByRole("region", { name: "Situação de acesso" }));
const confirmar = () => fireEvent.click(screen.getByRole("button", { name: "Confirmar" }));
const lista = () => within(screen.getByRole("list", { name: "Lista de usuários" }));

beforeEach(() => {
  getUsers.mockReset();
  for (const mock of [saveUser, unlockUser, killUserSession, resetUserPassword, setUserStatus, updateUserPermissions]) mock.mockReset().mockResolvedValue({ id: "u1" });
});

describe("Usuários: quadro de situação de acesso", () => {
  test("aparece mesmo quando está tudo liberado", async () => {
    comUsuario();
    abrir();
    const q = await quadro();
    expect(q.getByText("Liberado")).toBeTruthy();
    expect(q.queryByRole("button", { name: "Desbloquear" })).toBeNull();
  });

  test("bloqueado: desbloqueia", async () => {
    comUsuario({ lockedUntil: emUmaHora() });
    abrir();
    fireEvent.click((await quadro()).getByRole("button", { name: "Desbloquear" }));
    await waitFor(() => expect(unlockUser).toHaveBeenCalledWith("u1"));
    await waitFor(() => expect(getUsers).toHaveBeenCalledTimes(2));
  });

  test("conectado: desconecta depois de confirmar", async () => {
    comUsuario({ activeSession: { since: haUmaHora(), lastActivityAt: new Date().toISOString() } });
    abrir();
    fireEvent.click((await quadro()).getByRole("button", { name: "Desconectar" }));
    expect(killUserSession).not.toHaveBeenCalled();
    confirmar();
    await waitFor(() => expect(killUserSession).toHaveBeenCalledWith("u1"));
  });

  test("senha temporária: confirma, exige troca e mostra a senha uma vez", async () => {
    comUsuario({ accessProblem: { wrongPasswords: 5, blockedTries: 1, sessionConflicts: 0, lastAt: haUmaHora() } });
    abrir();
    fireEvent.click((await quadro()).getByRole("button", { name: "Gerar senha temporária" }));
    confirmar();
    await waitFor(() => expect(resetUserPassword).toHaveBeenCalled());
    const [id, dados] = resetUserPassword.mock.calls[0] as [string, { password: string; mustChangePassword: boolean }];
    expect(id).toBe("u1");
    expect(dados.mustChangePassword).toBe(true);
    expect(await screen.findByText(dados.password)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Copiar senha" })).toBeTruthy();
  });

  test("inativo: reativa", async () => {
    comUsuarios(pessoa("u0", "Ativa"), pessoa("u1", "Parada", { isActive: false }));
    abrir();
    fireEvent.click(await screen.findByRole("button", { name: /^Inativos/ }));
    fireEvent.click(lista().getByRole("button", { name: /Parada/ }));
    fireEvent.click((await quadro()).getByRole("button", { name: "Reativar" }));
    confirmar();
    await waitFor(() => expect(setUserStatus).toHaveBeenCalledWith("u1", true));
  });

  test("salvar dados depois da senha temporária mantém a troca obrigatória", async () => {
    getUsers.mockResolvedValue([pessoa("u1", "Pessoa Modelo", { mustChangePassword: true })]);
    getUsers.mockResolvedValueOnce([pessoa("u1", "Pessoa Modelo")]);
    abrir();
    fireEvent.click((await quadro()).getByRole("button", { name: "Gerar senha temporária" }));
    confirmar();
    await waitFor(() => expect(getUsers).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(screen.queryByRole("button", { name: "Confirmar" })).toBeNull());
    fireEvent.click(screen.getByRole("button", { name: "Salvar dados" }));
    await waitFor(() => expect(updateUserPermissions).toHaveBeenCalledWith("u1", expect.objectContaining({ mustChangePassword: true })));
  });

  test("clicar na lista durante a geração não perde a senha", async () => {
    comUsuarios(pessoa("u1", "Ana Livre"), pessoa("u2", "Bia Outra"));
    let concluir = () => {};
    resetUserPassword.mockReturnValue(new Promise<void>((resolve) => { concluir = resolve; }));
    abrir();
    fireEvent.click((await quadro()).getByRole("button", { name: "Gerar senha temporária" }));
    confirmar();
    fireEvent.click(lista().getByRole("button", { name: /Bia Outra/ }));
    concluir();
    expect(await screen.findByRole("button", { name: "Copiar senha" })).toBeTruthy();
    fireEvent.click(lista().getByRole("button", { name: /Ana Livre/ }));
    expect(screen.getByRole("button", { name: "Copiar senha" })).toBeTruthy();
  });

  test("falha sem resposta clara ainda mostra a senha, com aviso", async () => {
    comUsuario();
    resetUserPassword.mockRejectedValue(new Error("Failed to fetch"));
    abrir();
    fireEvent.click((await quadro()).getByRole("button", { name: "Gerar senha temporária" }));
    confirmar();
    expect(await screen.findByText(/Não foi possível confirmar/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Copiar senha" })).toBeTruthy();
  });

  test("recusa do servidor não mostra senha", async () => {
    comUsuario();
    resetUserPassword.mockRejectedValue(new ApiError("Sem permissão", 403));
    abrir();
    fireEvent.click((await quadro()).getByRole("button", { name: "Gerar senha temporária" }));
    confirmar();
    expect(await screen.findByText("Sem permissão")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Copiar senha" })).toBeNull();
  });

  test("mudança vinda do servidor atualiza o formulário sem apagar o que está sendo digitado", async () => {
    getUsers.mockResolvedValue([pessoa("u1", "Pessoa Modelo", { role: "VISUALIZACAO" })]);
    getUsers.mockResolvedValueOnce([pessoa("u1", "Pessoa Modelo")]);
    abrir();
    await quadro();
    fireEvent.change(screen.getByLabelText(/^Nome/), { target: { value: "Nome Digitado" } });
    fireEvent.focus(window);
    await waitFor(() => expect((screen.getByLabelText(/Modelo de acesso/) as HTMLSelectElement).value).toBe("VISUALIZACAO"));
    expect((screen.getByLabelText(/^Nome/) as HTMLInputElement).value).toBe("Nome Digitado");
  });

  test("mudança de outro dado no servidor não desfaz caixa marcada à mão", async () => {
    getUsers.mockResolvedValue([pessoa("u1", "Nome Novo")]);
    getUsers.mockResolvedValueOnce([pessoa("u1", "Pessoa Modelo")]);
    abrir();
    await quadro();
    fireEvent.click(screen.getByRole("checkbox", { name: /Usuário ativo/ }));
    fireEvent.focus(window);
    await waitFor(() => expect((screen.getByLabelText(/^Nome/) as HTMLInputElement).value).toBe("Nome Novo"));
    expect((screen.getByRole("checkbox", { name: /Usuário ativo/ }) as HTMLInputElement).checked).toBe(false);
  });

  test("quem não é Admin Geral não recebe ações sobre um ADMIN", async () => {
    comUsuario({ role: "ADMIN", lockedUntil: emUmaHora() });
    abrir("GESTAO_COMPLETA");
    const q = await quadro();
    expect(q.queryByRole("button", { name: "Desbloquear" })).toBeNull();
    expect(q.queryByRole("button", { name: "Gerar senha temporária" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Duplicar usuário" })).toBeNull();
  });
});

describe("Usuários: lista", () => {
  const equipe = () => comUsuarios(
    pessoa("u1", "Ana Livre"),
    pessoa("u2", "Bruno Travado", { lockedUntil: emUmaHora() }),
    pessoa("u3", "Carla Antiga", { isActive: false }),
  );

  test("inativos ficam fora da lista até serem pedidos", async () => {
    equipe();
    abrir();
    await screen.findByRole("list", { name: "Lista de usuários" });
    expect(lista().queryByText("Carla Antiga")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /^Inativos 1/ }));
    expect(lista().getByText("Carla Antiga")).toBeTruthy();
  });

  test("bloqueado vem primeiro e o filtro mostra só os bloqueados", async () => {
    equipe();
    abrir();
    await screen.findByRole("list", { name: "Lista de usuários" });
    expect(lista().getAllByRole("button")[0].textContent).toContain("Bruno Travado");
    fireEvent.click(screen.getByRole("button", { name: /^Bloqueados 1/ }));
    expect(lista().queryByText("Ana Livre")).toBeNull();
  });

  test("busca por nome", async () => {
    equipe();
    abrir();
    fireEvent.change(await screen.findByRole("searchbox", { name: "Buscar usuário" }), { target: { value: "ana" } });
    expect(lista().queryByText("Bruno Travado")).toBeNull();
    expect(lista().getByText("Ana Livre")).toBeTruthy();
  });

  test("avisa quando só há um Administrador geral e oferece duplicar", async () => {
    comUsuarios(pessoa("u1", "Chefe", { role: "ADMIN" }));
    abrir();
    fireEvent.click(await screen.findByRole("button", { name: "Criar o segundo" }));
    expect(screen.getByRole("heading", { name: "Duplicar usuário" })).toBeTruthy();
  });

  test("segundo Administrador geral com senha temporária ainda não conta", async () => {
    comUsuarios(
      pessoa("u1", "Chefe", { role: "ADMIN" }),
      pessoa("u2", "Chefe Novo", { role: "ADMIN", mustChangePassword: true, temporaryPasswordExpiresAt: "2099-01-01T12:00:00.000Z" }),
    );
    abrir();
    expect(await screen.findByText(/ainda não definiu a própria senha/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Criar o segundo" })).toBeNull();
  });

  test("tela parada deixa de consultar o servidor", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      comUsuario();
      abrir();
      await quadro();
      await vi.advanceTimersByTimeAsync(6 * 60_000);
      const consultas = getUsers.mock.calls.length;
      expect(consultas).toBeGreaterThan(1);
      await vi.advanceTimersByTimeAsync(10 * 60_000);
      expect(getUsers.mock.calls.length).toBe(consultas);
    } finally {
      vi.useRealTimers();
    }
  });

  test("atualiza sozinha quando a janela volta ao foco", async () => {
    comUsuario();
    abrir();
    await quadro();
    fireEvent.focus(window);
    await waitFor(() => expect(getUsers).toHaveBeenCalledTimes(2));
  });
});

describe("Usuários: duplicar", () => {
  test("cria com o mesmo modelo, apontando a origem", async () => {
    comUsuario();
    abrir();
    fireEvent.click(await screen.findByRole("button", { name: "Duplicar usuário" }));
    expect(screen.getByRole("heading", { name: "Duplicar usuário" })).toBeTruthy();
    expect((screen.getByLabelText(/Modelo de acesso/) as HTMLSelectElement).disabled).toBe(true);
    fireEvent.change(screen.getByLabelText(/^Nome/), { target: { value: "Pessoa Nova" } });
    fireEvent.change(screen.getByLabelText(/^E-mail/), { target: { value: "nova@exemplo.local" } });
    fireEvent.change(screen.getByLabelText("Senha inicial", { selector: "input" }), { target: { value: "Senha1234" } });
    fireEvent.change(screen.getByLabelText("Confirmar senha", { selector: "input" }), { target: { value: "Senha1234" } });
    fireEvent.click(screen.getByRole("button", { name: "Criar usuário" }));
    await waitFor(() => expect(saveUser).toHaveBeenCalledWith({
      name: "Pessoa Nova", email: "nova@exemplo.local", password: "Senha1234", role: "ESTOQUISTA", copyFromUserId: "u1",
    }));
  });

  test("Novo usuário depois de duplicar não leva a origem junto", async () => {
    comUsuario();
    abrir();
    fireEvent.click(await screen.findByRole("button", { name: "Duplicar usuário" }));
    fireEvent.click(screen.getByRole("button", { name: "Novo usuário" }));
    expect(screen.getByRole("heading", { name: "Novo usuário" })).toBeTruthy();
    expect((screen.getByLabelText(/Modelo de acesso/) as HTMLSelectElement).disabled).toBe(false);
  });
});

describe("Usuários: quem só visualiza", () => {
  test("vê a lista, sem quadro nem filtros de conexão", async () => {
    comUsuario();
    getMenuPermissions.mockClear();
    // O servidor recusa os modelos a quem só visualiza: a tela não pode depender deles.
    getMenuPermissions.mockRejectedValueOnce(new ApiError("Sem permissão", 403));
    abrir("GESTAO_COMPLETA", false);
    expect(await lista().findByText("Ativo")).toBeTruthy();
    expect(screen.queryByRole("region", { name: "Situação de acesso" })).toBeNull();
    expect(screen.queryByRole("button", { name: /Conectados/ })).toBeNull();
    expect(screen.queryByRole("button", { name: "Permissões" })).toBeNull();
    expect(getMenuPermissions).not.toHaveBeenCalled();
    expect(screen.queryByText(/A tela não pôde ser atualizada/)).toBeNull();
  });
});
