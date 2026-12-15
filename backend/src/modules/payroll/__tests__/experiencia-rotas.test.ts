import express from "express";
import request from "supertest";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

// Rotas e avisos com o banco de mentira. Pessoas e datas fictícias.
vi.mock("../../../config/database.js", () => {
  const prisma: Record<string, unknown> = {
    employee: { findMany: vi.fn() },
    experienciaContrato: { create: vi.fn(), update: vi.fn() },
    experienciaAvaliacao: { upsert: vi.fn() },
    user: { findMany: vi.fn() },
    notification: { findFirst: vi.fn() },
    notificationRecipient: { createMany: vi.fn() },
    $transaction: vi.fn(),
  };
  return { prisma };
});
vi.mock("../../security/security-utils.js", () => ({ getSessionUser: vi.fn(), auditLog: vi.fn(), requestIp: vi.fn(() => "127.0.0.1") }));
vi.mock("../../security/menu-permissions.js", () => ({ userHasPermission: vi.fn() }));
vi.mock("../../avisos/notifications.service.js", () => ({ notifyUsers: vi.fn() }));

import { prisma } from "../../../config/database.js";
import { getSessionUser } from "../../security/security-utils.js";
import { userHasPermission } from "../../security/menu-permissions.js";
import { notifyUsers } from "../../avisos/notifications.service.js";
import { experienciaRouter } from "../experiencia.routes.js";
import { avisarPrazosDeExperiencia, listarExperiencias, semDetalhes } from "../experiencia.service.js";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const db = prisma as any;
const app = express();
app.use(express.json());
app.use("/payroll/experiencia", experienciaRouter);

const d = (s: string) => new Date(`${s}T00:00:00.000Z`);
const pessoa = (over: Record<string, unknown> = {}) => ({
  id: "p1", firstName: "Maria", lastName: "Exemplo", displayName: null, position: "Cozinheira", sector: "Cozinha", modality: "CLT",
  admissionDate: d("2026-08-18"), admissaoCarteira: d("2026-09-17"), inicioGorjeta: null, terminationDate: null, baseSalary: 3000,
  isActive: true, contratosExperiencia: [], payrollItems: [], ...over,
});

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-19T12:00:00.000Z"));
  vi.clearAllMocks();
  vi.mocked(getSessionUser).mockResolvedValue({ id: "u1", name: "Gestor", role: "ADMIN" } as never);
  db.employee.findMany.mockResolvedValue([pessoa()]);
  db.$transaction.mockImplementation(async (fn: (tx: unknown) => unknown) => fn(db));
  db.experienciaContrato.create.mockResolvedValue({ id: "c1" });
  db.notification.findFirst.mockResolvedValue(null);
  db.experienciaAvaliacao.upsert.mockResolvedValue({ id: "a1" });
  db.user.findMany.mockResolvedValue([{ id: "u1", role: "ADMIN" }, { id: "u2", role: "ESTOQUISTA" }]);
  vi.mocked(userHasPermission).mockImplementation(async (u) => u.id === "u1");
  vi.mocked(notifyUsers).mockResolvedValue({ id: "n1", userIds: ["u1"] });
});
afterEach(() => vi.useRealTimers());

describe("listarExperiencias", () => {
  test("conta pelo registro em carteira e marca quem trabalhou antes dele", async () => {
    const { linhas } = await listarExperiencias("2026-12-05", true);
    expect(linhas[0]).toMatchObject({ inicio: "2026-09-17", etapa: 2, fim2: "2026-12-15", situacao: "DECIDIR", seguiuSemDecisao: true, diasAntesDoRegistro: 30, indenizacaoSeDesligarHoje: 500 });
  });

  test("linha gravada do teste não vale para o contrato registrado depois", async () => {
    const teste = { id: "c0", tipo: "TESTE", inicio: d("2026-07-18"), inicioManual: false, dias1: 45, dias2: 0, dispensado: false, observacao: null, avaliacoes: [{ etapa: 1, decisao: "EFETIVAR", updatedAt: d("2026-08-18") }] };
    db.employee.findMany.mockResolvedValue([pessoa({ contratosExperiencia: [teste] })]);
    expect((await listarExperiencias("2026-09-26")).linhas[0]).toMatchObject({ inicio: "2026-09-17", situacao: "EM_ANDAMENTO", avaliacoes: [] });
  });

  test("admitido há muito tempo fica de fora e pode ser incluído à mão", async () => {
    db.employee.findMany.mockResolvedValue([pessoa({ admissionDate: d("2024-01-01"), admissaoCarteira: d("2024-01-01") })]);
    const lista = await listarExperiencias("2026-12-19");
    expect(lista.linhas).toEqual([]);
    expect(lista.fora).toEqual([{ employeeId: "p1", nome: "Maria Exemplo" }]);
  });

  test.each([
    ["sem registro em carteira", { modality: "NAO_CLT", admissaoCarteira: null }],
    ["CLT sem a data de registro no cadastro", { admissaoCarteira: null }],
    ["registro antigo de quem saiu e voltou", { vinculos: [{ saida: d("2026-10-10") }] }],
  ])("não entra nem na lista nem em quem pode ser incluído: %s", async (_caso, over) => {
    db.employee.findMany.mockResolvedValue([pessoa(over)]);
    const lista = await listarExperiencias("2026-12-05");
    expect(lista.linhas).toEqual([]);
    expect(lista.fora).toEqual([]);
  });
});

describe("avisarPrazosDeExperiencia", () => {
  test("avisa só quem vê o módulo, com chave por pessoa, prazo e marco", async () => {
    db.employee.findMany.mockResolvedValue([pessoa({ admissionDate: d("2026-11-01"), admissaoCarteira: d("2026-11-01") })]);
    // 45 dias a partir de 01/11 terminam em 15/12.
    expect(await avisarPrazosDeExperiencia("2026-12-07")).toBe(1);
    expect(notifyUsers).toHaveBeenCalledWith(db, expect.objectContaining({
      type: "DEADLINE", userIds: ["u1"], dedupeKey: "experiencia:p1:2026-12-15:15", link: "/modulo/employee-probation",
    }));
  });

  test("rotina liberada depois do aviso: a pessoa também passa a recebê-lo, sem repetir o aviso", async () => {
    db.employee.findMany.mockResolvedValue([pessoa({ admissionDate: d("2026-11-01"), admissaoCarteira: d("2026-11-01") })]);
    db.notification.findFirst.mockResolvedValue({ id: "n0" });
    vi.mocked(userHasPermission).mockResolvedValue(true);
    expect(await avisarPrazosDeExperiencia("2026-12-07")).toBe(0);
    expect(notifyUsers).not.toHaveBeenCalled();
    expect(db.notificationRecipient.createMany).toHaveBeenCalledWith({
      data: [{ notificationId: "n0", userId: "u1" }, { notificationId: "n0", userId: "u2" }], skipDuplicates: true,
    });
  });


  const corpo = () => vi.mocked(notifyUsers).mock.calls[0][1].body;
  const registrada = (inicio: string, over: Record<string, unknown> = {}) =>
    pessoa({ admissionDate: d(inicio), admissaoCarteira: d(inicio), ...over });

  test("decidiu não continuar e o prazo passou: avisa que venceu, sem mandar lançar em data passada", async () => {
    const contrato = { id: "c1", tipo: "REGISTRADO", inicio: d("2026-09-17"), inicioManual: false, dias1: 45, dias2: 45, dispensado: false, observacao: null,
      avaliacoes: [{ etapa: 1, decisao: "PRORROGAR", updatedAt: d("2026-10-18") }, { etapa: 2, decisao: "ENCERRAR", updatedAt: d("2026-11-17") }] };
    db.employee.findMany.mockResolvedValue([registrada("2026-09-17", { contratosExperiencia: [contrato] })]);
    await avisarPrazosDeExperiencia("2026-12-16");
    expect(corpo()).toContain("sem rescisão lançada");
    expect(corpo()).not.toContain("Lance a rescisão até");
  });

  test("fim no domingo: no fim de semana não diz que é hoje o último dia", async () => {
    // 45 dias a partir de 29/10 terminam no domingo 13/12; o último dia útil foi 11/12.
    db.employee.findMany.mockResolvedValue([registrada("2026-10-29", {})]);
    await avisarPrazosDeExperiencia("2026-12-12");
    expect(vi.mocked(notifyUsers).mock.calls[0][1].title).toContain("o último dia útil para decidir já passou");
    expect(corpo()).toContain("11/12/2026");
  });

  test("prorrogação sem registro: o limite informado é o dia útil", async () => {
    // 90 dias a partir de 06/10 terminam no domingo 03/01/2027.
    db.employee.findMany.mockResolvedValue([registrada("2026-10-06")]);
    await avisarPrazosDeExperiencia("2026-12-14");
    expect(vi.mocked(notifyUsers).mock.calls[0][1].title).toBe("Maria Exemplo: último prazo, decidir até 31/12/2026");
    expect(corpo()).toContain("Este é o último prazo.");
  });

  test("longe do prazo não avisa", async () => {
    expect(await avisarPrazosDeExperiencia("2026-09-21")).toBe(0);
    expect(notifyUsers).not.toHaveBeenCalled();
  });
});

describe("PUT avaliação", () => {
  const url = "/payroll/experiencia/p1/avaliacao";

  test("primeira avaliação cria o contrato com os prazos calculados", async () => {
    const r = await request(app).put(`${url}/1`).send({ pontualidade: 4, decisao: "PRORROGAR" });
    expect(r.status).toBe(200);
    expect(db.experienciaContrato.create.mock.calls[0][0].data).toMatchObject({ employeeId: "p1", inicio: d("2026-09-17"), dias1: 45, dias2: 45 });
    expect(db.experienciaAvaliacao.upsert.mock.calls[0][0].create).toMatchObject({ etapa: 1, decisao: "PRORROGAR", pontualidade: 4 });
  });

  test("não há segunda prorrogação, e não se efetiva no primeiro período", async () => {
    expect((await request(app).put(`${url}/2`).send({ decisao: "PRORROGAR" })).status).toBe(400);
    expect((await request(app).put(`${url}/1`).send({ decisao: "EFETIVAR" })).status).toBe(400);
    expect(db.experienciaAvaliacao.upsert).not.toHaveBeenCalled();
  });
});

describe("PUT prazos", () => {
  test("recusa mais de 90 dias", async () => {
    const r = await request(app).put("/payroll/experiencia/p1").send({ inicio: "2026-09-17", dias1: 60, dias2: 45 });
    expect(r.status).toBe(400);
    expect(db.experienciaContrato.create).not.toHaveBeenCalled();
  });
});

describe("auditoria: quem entra na lista e o que pode ser gravado", () => {
  const linhaDe = (over: Record<string, unknown>) => ({
    id: "c1", tipo: "TESTE", inicio: d("2026-11-01"), inicioManual: false, dias1: 45, dias2: 0, dispensado: false, observacao: null,
    avaliacoes: [{ etapa: 1, decisao: null, updatedAt: d("2026-11-10") }], ...over,
  });

  test("readmitido não herda a decisão do vínculo anterior e é avisado disso", async () => {
    const antigo = linhaDe({ tipo: "REGISTRADO", inicio: d("2026-09-01"), dias2: 45, avaliacoes: [{ etapa: 1, decisao: "ENCERRAR", updatedAt: d("2026-10-01") }] });
    db.employee.findMany.mockResolvedValue([pessoa({ admissionDate: d("2026-11-03"), admissaoCarteira: d("2026-11-03"), vinculos: [{ saida: d("2026-10-10") }], contratosExperiencia: [antigo] })]);
    expect((await listarExperiencias("2026-11-20")).linhas[0]).toMatchObject({ inicio: "2026-11-03", decisao: null, saidaAnterior: "2026-10-10", avaliacoes: [] });
  });

  test("recusa início cujo prazo acaba antes da admissão", async () => {
    const r = await request(app).put("/payroll/experiencia/p1").send({ inicio: "2025-09-17", dias1: 45, dias2: 45 });
    expect(r.status).toBe(400);
    expect(db.experienciaContrato.create).not.toHaveBeenCalled();
  });

  test("não grava prazo para quem não tem data de registro", async () => {
    db.employee.findMany.mockResolvedValue([pessoa({ admissaoCarteira: null })]);
    const r = await request(app).put("/payroll/experiencia/p1").send({ inicio: "2026-09-17", dias1: 45, dias2: 45 });
    expect(r.status).toBe(404);
    expect(db.experienciaContrato.create).not.toHaveBeenCalled();
  });

  test("indicadores só de quem está na lista", async () => {
    db.employee.findMany.mockResolvedValue([pessoa({ admissionDate: d("2024-01-01"), admissaoCarteira: d("2024-01-01") })]);
    expect((await request(app).get("/payroll/experiencia/p1/indicadores")).status).toBe(404);
  });

  test("quem só vê não recebe os nomes de fora da lista", async () => {
    db.employee.findMany.mockResolvedValue([pessoa({ admissionDate: d("2024-01-01"), admissaoCarteira: d("2024-01-01") })]);
    vi.mocked(userHasPermission).mockResolvedValue(false);
    expect((await request(app).get("/payroll/experiencia")).body.fora).toEqual([]);
  });
});

describe("auditoria: privacidade, avisos e gravações", () => {
  const gravado = (over: Record<string, unknown> = {}) => ({
    id: "c1", tipo: "REGISTRADO", inicio: d("2026-09-17"), inicioManual: false, dias1: 45, dias2: 45, dispensado: false, observacao: null, avaliacoes: [], ...over,
  });

  test("o motivo do desligamento só vai para quem pode ver funcionários", async () => {
    const saiu = pessoa({ isActive: false, terminationDate: d("2026-11-20"), terminationReason: "Pedido de demissão" });
    db.employee.findMany.mockResolvedValue([saiu]);
    expect((await listarExperiencias("2026-12-05", false, false)).linhas[0].desfecho?.texto).not.toContain("Pedido de demissão");
    expect((await listarExperiencias("2026-12-05", false, true)).linhas[0].desfecho?.texto).toContain("Motivo: Pedido de demissão.");
  });

  test("sem a permissão de Ocorrências ficam só faltas e atrasos", () => {
    const completo = { de: "2026-10-01", ate: "2026-12-01", faltas: ["2026-10-20"], atestados: ["2026-11-03"], atrasos: { dias: 2, minutos: 30 }, ocorrencias: [{ data: "2026-11-10", tipo: "Advertência", descricao: "Texto" }] };
    expect(semDetalhes(completo)).toEqual({ ...completo, atestados: null, ocorrencias: null });
  });

  test("aviso já enviado com a chave antiga não é repetido nem recriado", async () => {
    db.employee.findMany.mockResolvedValue([pessoa({ admissionDate: d("2026-11-01"), admissaoCarteira: d("2026-11-01") })]);
    db.notification.findFirst.mockResolvedValue({ id: "n0" });
    await avisarPrazosDeExperiencia("2026-12-07");
    expect(db.notification.findFirst).toHaveBeenCalledWith({
      where: { dedupeKey: { in: ["experiencia:p1:2026-12-15:15", "experiencia:p1:2026-12-15:15:confirmar"] } }, select: { id: true },
    });
    expect(notifyUsers).not.toHaveBeenCalled();
  });

  test("a nota de 'sem decisão' não aparece com avaliação da prorrogação gravada antes do fim do primeiro período", async () => {
    const adiantada = gravado({ avaliacoes: [{ etapa: 2, decisao: null, updatedAt: d("2026-10-10") }] });
    db.employee.findMany.mockResolvedValue([pessoa({ contratosExperiencia: [adiantada] })]);
    expect((await listarExperiencias("2026-10-20")).linhas[0].seguiuSemDecisao).toBe(false);
  });

  test("quem tem contrato gravado também sai da lista 30 dias depois do último prazo", async () => {
    db.employee.findMany.mockResolvedValue([pessoa({ admissaoCarteira: d("2025-01-01"), contratosExperiencia: [gravado({ inicio: d("2025-01-01") })] })]);
    expect((await listarExperiencias("2026-12-19")).linhas).toEqual([]);
  });

  test("gravar prazos sem informar 'dispensado' mantém o que já estava", async () => {
    db.employee.findMany.mockResolvedValue([pessoa({ contratosExperiencia: [gravado({ dispensado: true })] })]);
    db.experienciaContrato.update.mockResolvedValue({ id: "c1" });
    const r = await request(app).put("/payroll/experiencia/p1").send({ inicio: "2026-09-17", dias1: 45, dias2: 45 });
    expect(r.status).toBe(200);
    expect(db.experienciaContrato.update.mock.calls[0][0].data.dispensado).toBe(true);
  });

  test("duas gravações ao mesmo tempo viram conflito claro, não erro 500", async () => {
    db.$transaction.mockRejectedValue(Object.assign(new Error("unique"), { code: "P2002" }));
    const r = await request(app).put("/payroll/experiencia/p1").send({ inicio: "2026-09-17", dias1: 45, dias2: 45 });
    expect(r.status).toBe(409);
  });

  test("avaliação da prorrogação antes do fim do primeiro período e sem prorrogação decidida é recusada", async () => {
    // Registrado em 10/12 (hoje, no teste, é 19/12): o primeiro período vai até 23/01.
    db.employee.findMany.mockResolvedValue([pessoa({ admissionDate: d("2026-12-10"), admissaoCarteira: d("2026-12-10") })]);
    const r = await request(app).put("/payroll/experiencia/p1/avaliacao/2").send({ pontualidade: 4 });
    expect(r.status).toBe(400);
    expect(db.experienciaAvaliacao.upsert).not.toHaveBeenCalled();
  });

  test("pessoa dispensada da experiência não recebe avaliação", async () => {
    db.employee.findMany.mockResolvedValue([pessoa({ contratosExperiencia: [gravado({ dispensado: true })] })]);
    expect((await request(app).put("/payroll/experiencia/p1/avaliacao/1").send({ pontualidade: 4 })).status).toBe(400);
  });
});
