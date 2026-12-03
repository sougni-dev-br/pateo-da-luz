import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, test, vi } from "vitest";
import { SessionContext, type SessionContextValue } from "../../context/SessionContext";
import { Users } from "../Users";

const getUsers = vi.fn();
const saveUser = vi.fn();
const unlockUser = vi.fn();
vi.mock("../../api/client", async () => {
  const real = await vi.importActual<typeof import("../../api/client")>("../../api/client");
  return {
    ...real,
    getUsers: () => getUsers(),
    getMenuPermissions: async () => ({ menus: [], accessLevels: [], actions: [], rolePermissions: {}, roleModulePermissions: {} }),
    saveUser: (...args: unknown[]) => saveUser(...args),
    unlockUser: (...args: unknown[]) => unlockUser(...args),
  };
});

const base = { role: "ESTOQUISTA", isActive: true, mustChangePassword: false, lastLoginAt: null, modulePermissions: {} };
const emUmaHora = () => new Date(Date.now() + 3_600_000).toISOString();
const haUmaHora = () => new Date(Date.now() - 3_600_000).toISOString();

function abrir(role: "ADMIN" | "GESTAO_COMPLETA" = "ADMIN") {
  const sessao = {
    user: { id: "eu", name: "Quem Opera", email: "eu@exemplo.local", role },
    hasPermission: () => true,
    canAccessSection: () => true,
  } as unknown as SessionContextValue;
  return render(<SessionContext.Provider value={sessao}><Users /></SessionContext.Provider>);
}

const comUsuario = (extra: object) => getUsers.mockResolvedValue([{ ...base, id: "u1", name: "Pessoa Modelo", email: "modelo@exemplo.local", ...extra }]);

describe("Usuários: bloqueio", () => {
  beforeEach(() => {
    getUsers.mockReset();
    unlockUser.mockReset().mockResolvedValue({ id: "u1" });
  });

  test("usuário bloqueado mostra o aviso e o botão desbloqueia", async () => {
    comUsuario({ lockedUntil: emUmaHora() });
    abrir();
    fireEvent.click(await screen.findByRole("button", { name: "Desbloquear" }));
    await waitFor(() => expect(unlockUser).toHaveBeenCalledWith("u1"));
    await waitFor(() => expect(getUsers).toHaveBeenCalledTimes(2));
  });

  test("bloqueio vencido não aparece", async () => {
    comUsuario({ lockedUntil: haUmaHora() });
    abrir();
    await screen.findByRole("button", { name: "Duplicar usuário" });
    expect(screen.queryByRole("button", { name: "Desbloquear" })).toBeNull();
  });

  test("quem não é Admin Geral não recebe ações sobre um ADMIN", async () => {
    comUsuario({ role: "ADMIN", lockedUntil: emUmaHora() });
    abrir("GESTAO_COMPLETA");
    expect(await screen.findByText(/Bloqueado até/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Desbloquear" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Duplicar usuário" })).toBeNull();
  });
});

describe("Usuários: duplicar", () => {
  beforeEach(() => {
    getUsers.mockReset();
    saveUser.mockReset().mockResolvedValue({ id: "u2" });
  });

  test("cria com o mesmo modelo, apontando a origem", async () => {
    comUsuario({});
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
    comUsuario({});
    abrir();
    fireEvent.click(await screen.findByRole("button", { name: "Duplicar usuário" }));
    fireEvent.click(screen.getByRole("button", { name: "Novo usuário" }));
    expect(screen.getByRole("heading", { name: "Novo usuário" })).toBeTruthy();
    expect((screen.getByLabelText(/Modelo de acesso/) as HTMLSelectElement).disabled).toBe(false);
  });
});
