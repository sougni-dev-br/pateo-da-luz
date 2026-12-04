import { render, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { App } from "../App";
import { getMe, type AppUser } from "../api/client";

vi.mock("../api/client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../api/client")>()),
  getMe: vi.fn(),
  getMenuFavorites: vi.fn(async () => []),
  getStockCountSessions: vi.fn(async () => [])
}));

const usuario = (menuPermissions: Record<string, string>): AppUser =>
  ({
    id: "u1",
    name: "Pessoa Ficticia",
    email: "pessoa@exemplo.test",
    role: "USER",
    isActive: true,
    mustChangePassword: false,
    menuPermissions
  }) as unknown as AppUser;

const abrir = (caminho: string) =>
  render(
    <MemoryRouter initialEntries={[caminho]}>
      <App />
    </MemoryRouter>
  );

const faixa = (container: HTMLElement) => container.querySelector(".ds-saudacao--faixa");
const barra = (container: HTMLElement) => container.querySelector(".ds-saudacao--topbar");

describe("saudação no celular", () => {
  beforeEach(() => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("[]", { headers: { "Content-Type": "application/json" } })));
    window.scrollTo = vi.fn();
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  test("quem não tem Dashboard vê a faixa na sua tela inicial", async () => {
    vi.mocked(getMe).mockResolvedValue(usuario({ dashboard: "NONE", purchases: "FULL" }));
    const { container } = abrir("/");
    await waitFor(() => expect(faixa(container)).not.toBeNull(), { timeout: 5000 });
  });

  test("quem tem Dashboard vê a faixa no Dashboard", async () => {
    vi.mocked(getMe).mockResolvedValue(usuario({ dashboard: "VIEW", purchases: "FULL" }));
    const { container } = abrir("/");
    await waitFor(() => expect(faixa(container)).not.toBeNull(), { timeout: 5000 });
  });

  test("fora da tela inicial a faixa não aparece", async () => {
    vi.mocked(getMe).mockResolvedValue(usuario({ dashboard: "VIEW", purchases: "FULL" }));
    const { container } = abrir("/compras");
    await waitFor(() => expect(barra(container)).not.toBeNull(), { timeout: 5000 });
    expect(faixa(container)).toBeNull();
  });
});
