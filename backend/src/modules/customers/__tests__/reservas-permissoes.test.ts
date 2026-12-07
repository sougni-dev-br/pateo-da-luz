import express from "express";
import request from "supertest";
import { beforeEach, describe, expect, test, vi } from "vitest";

// Portão de acesso do módulo Reservas & Eventos. Os prefixos são de topo: sem entrada no mapa de
// permissões, requireMenuAccess deixaria a requisição passar sem sessão.
vi.mock("../../../config/database.js", () => ({ prisma: { $queryRaw: vi.fn(), $executeRaw: vi.fn() } }));
vi.mock("../../security/security-utils.js", () => ({ getSessionUser: vi.fn() }));

import { prisma } from "../../../config/database.js";
import { getSessionUser } from "../../security/security-utils.js";
import { menuCatalog, requireMenuAccess, resolvePermissionContext } from "../../security/menu-permissions.js";

const app = express();
app.use(express.json());
app.use(requireMenuAccess);
app.use((_req, res) => { res.status(200).json({ passou: true }); });

const contexto = (method: string, path: string) =>
  resolvePermissionContext({ method, path, originalUrl: path, baseUrl: "", url: path, query: {}, body: {} } as never);

const ROTAS: Array<[string, string, string, string]> = [
  ["POST", "/customers/search", "customers", "view"],
  ["GET", "/customers/options", "customers", "view"],
  ["GET", "/customers/abc", "customers", "view"],
  ["POST", "/customers", "customers", "create"],
  ["PUT", "/customers/abc", "customers", "edit"],
  ["PUT", "/customers/abc/consent", "customers", "edit"],
  ["POST", "/customers/abc/anonymize", "customers", "admin"],
  ["POST", "/customers/export", "customers-export", "view"],
  // Em outro método o Express entrega estes caminhos à rota /:id: valem as regras de cliente.
  ["PUT", "/customers/search", "customers", "edit"],
  ["PUT", "/customers/export", "customers", "edit"],
  ["GET", "/reservations/agenda", "reservations", "view"],
  ["POST", "/reservations", "reservations", "create"],
  ["POST", "/reservations/customer-lookup", "reservations", "create"],
  ["PUT", "/reservations/abc", "reservations", "edit"],
  ["POST", "/reservations/abc/status", "reservations", "edit"],
  ["POST", "/reservations/abc/check-in", "reservations", "edit"],
  ["POST", "/reservations/abc/undo-status", "reservations", "approve"],
  ["PUT", "/reservations/abc/consumption", "reservations", "edit"],
  ["GET", "/reservations/settings", "reservations", "view"],
  ["PUT", "/reservations/settings", "reservations", "admin"],
  ["POST", "/reservations/types", "reservations", "admin"],
  ["PUT", "/reservations/areas/abc", "reservations", "admin"],
  ["POST", "/reservations/sources", "reservations", "admin"],
  ["GET", "/reservation-events", "reservation-events", "view"],
  ["PUT", "/reservation-events/abc", "reservation-events", "edit"],
  ["PUT", "/reservation-events/abc/items", "reservation-events", "edit"],
  ["POST", "/reservation-events/abc/status", "reservation-events", "edit"],
  ["GET", "/reservation-events/abc/installments", "reservation-events-values", "view"],
  ["POST", "/reservation-events/abc/installments", "reservation-events-values", "create"],
  ["PUT", "/reservation-events/abc/installments/p1", "reservation-events-values", "edit"],
  ["POST", "/reservation-events/abc/installments/p1/payment", "reservation-events-values", "create"],
  ["POST", "/reservation-events/abc/installments/p1/reverse", "reservation-events-values", "delete"],
  ["DELETE", "/reservation-events/abc/installments/p1", "reservation-events-values", "delete"],
  ["PUT", "/reservation-events/abc/refund", "reservation-events-values", "edit"],
];

beforeEach(() => {
  vi.mocked(prisma.$queryRaw).mockReset();
  vi.mocked(getSessionUser).mockReset();
});

describe("mapa de permissões de reservas, eventos e clientes", () => {
  test.each(ROTAS)("%s %s → %s / %s", async (method, path, menuId, action) => {
    await expect(contexto(method, path)).resolves.toMatchObject({ menuId, action });
  });

  test.each(["reservations", "reservation-events", "reservation-events-values", "customers", "customers-export"])(
    "%s está no catálogo (aparece em Usuários > Permissões)",
    (id) => {
      expect(menuCatalog.map((m) => m.id)).toContain(id);
    },
  );

  test("não captura o Painel de eventos, que continua com o módulo próprio", async () => {
    await expect(contexto("GET", "/events/agenda")).resolves.toMatchObject({ menuId: "events" });
  });
});

describe("portão de acesso", () => {
  test.each(ROTAS)("%s %s sem sessão responde 401", async (method, path) => {
    vi.mocked(getSessionUser).mockResolvedValue(null as never);
    const r = await request(app)[method.toLowerCase() as "get" | "post" | "put" | "delete"](path);
    expect(r.status).toBe(401);
  });

  test.each(ROTAS)("%s %s com sessão sem permissão responde 403 com mensagem", async (method, path) => {
    vi.mocked(getSessionUser).mockResolvedValue({ id: "u1", role: "VISUALIZACAO", mustChangePassword: false } as never);
    vi.mocked(prisma.$queryRaw).mockResolvedValue([] as never);
    const r = await request(app)[method.toLowerCase() as "get" | "post" | "put" | "delete"](path);
    expect(r.status).toBe(403);
    expect(r.body.message).toMatch(/permissao/i);
  });

  test("quem vê reservas não ganha acesso à lista de clientes nem à exportação", async () => {
    vi.mocked(getSessionUser).mockResolvedValue({ id: "u1", role: "VISUALIZACAO", mustChangePassword: false } as never);
    vi.mocked(prisma.$queryRaw).mockResolvedValue([
      { menuId: "reservations", canView: true, canCreate: true, canEdit: true, canDelete: false, canApprove: false, canAdmin: false },
    ] as never);
    expect((await request(app).post("/customers/search")).status).toBe(403);
    expect((await request(app).post("/customers/export")).status).toBe(403);
  });

  test("quem vê clientes não exporta sem o módulo de exportação", async () => {
    vi.mocked(getSessionUser).mockResolvedValue({ id: "u1", role: "GESTAO_COMPLETA", mustChangePassword: false } as never);
    vi.mocked(prisma.$queryRaw).mockResolvedValue([
      { menuId: "customers", canView: true, canCreate: true, canEdit: true, canDelete: false, canApprove: false, canAdmin: false },
    ] as never);
    expect((await request(app).post("/customers/search")).status).toBe(200);
    expect((await request(app).post("/customers/export")).status).toBe(403);
  });
});
