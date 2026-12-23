import express from "express";
import request from "supertest";
import { beforeEach, describe, expect, test, vi } from "vitest";

// Programação de férias: período e prazo vêm da data de registro; a rota só grava o que a
// casa decidiu. Banco de mentira; "hoje" fixo em 15/10/2026.
vi.mock("../../../config/database.js", () => {
  const prisma: Record<string, unknown> = {
    employee: { findMany: vi.fn(), findFirst: vi.fn() },
    feriasProgramacao: { create: vi.fn(), findUnique: vi.fn(), update: vi.fn(), delete: vi.fn() },
    feriasSolicitacao: { findUnique: vi.fn(), upsert: vi.fn(), delete: vi.fn() },
    payrollItem: { findMany: vi.fn() },
    $queryRaw: vi.fn(async () => []),
  };
  // A transação roda o callback com o mesmo banco de mentira (o FOR UPDATE é só uma consulta).
  prisma.$transaction = vi.fn(async (fn: (tx: unknown) => unknown) => fn(prisma));
  return { prisma };
});
vi.mock("../../security/security-utils.js", () => ({
  getSessionUser: vi.fn(), auditLog: vi.fn(), requestIp: vi.fn(() => "127.0.0.1"),
}));
vi.mock("../salario-combinado.service.js", () => ({ mapaCombinados: vi.fn(async () => new Map<string, number>()) }));
vi.mock("../extras-comum.js", () => ({ hojeEmSaoPaulo: () => "2026-10-15" }));

import { prisma } from "../../../config/database.js";
import { auditLog, getSessionUser } from "../../security/security-utils.js";
import { mapaCombinados } from "../salario-combinado.service.js";
import { carregarFerias, contarAlertas, contarDireitoChegando, feriasRouter, montarPessoa } from "../ferias.routes.js";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const db = prisma as any;
const app = express();
app.use(express.json());
app.use("/payroll/ferias", feriasRouter);

const d = (s: string) => new Date(`${s}T00:00:00.000Z`);
const eliana = (extra: Record<string, unknown> = {}) => ({
  id: "e1", firstName: "Eliana", lastName: "Souza", displayName: null,
  admissionDate: d("2025-03-01"), admissaoCarteira: null, company: { tradeName: "Pateo" },
  feriasProgramadas: [], feriasRegistradas: [], ...extra,
});

beforeEach(() => {
  vi.clearAllMocks();
  (getSessionUser as unknown as ReturnType<typeof vi.fn>).mockResolvedValue({ id: "u1" });
  db.employee.findFirst.mockResolvedValue(eliana());
  db.employee.findMany.mockResolvedValue([eliana()]);
  db.feriasProgramacao.create.mockResolvedValue({ id: "f1" });
  db.payrollItem.findMany.mockResolvedValue([]);
});

describe("GET /payroll/ferias", () => {
  test("lista só quem tem data-base e separa quem está sem data", async () => {
    db.employee.findMany.mockResolvedValue([eliana(), eliana({ id: "e2", firstName: "Sem", admissionDate: null })]);
    const r = await request(app).get("/payroll/ferias");
    expect(r.status).toBe(200);
    expect(r.body.hoje).toBe("2026-10-15");
    expect(r.body.pessoas).toHaveLength(1);
    expect(r.body.semDataDeAdmissao).toEqual([{ employeeId: "e2", nome: "Sem Souza" }]);
    expect(r.body.pessoas[0].periodos[0].limiteInicioGozo).toBe("2027-01-30");
  });

  test("devolve o apelido em nome e o nome do cadastro em nomeCompleto", () => {
    const p = montarPessoa(eliana({ displayName: "Eli" }) as never, "2026-10-15");
    expect(p.nome).toBe("Eli");
    expect(p.nomeCompleto).toBe("Eliana Souza");
    expect(montarPessoa(eliana() as never, "2026-10-15")).toMatchObject({ nome: "Eliana Souza", nomeCompleto: "Eliana Souza" });
  });

  test("a data de registro em carteira vale mais que a admissão", () => {
    const p = montarPessoa(eliana({ admissaoCarteira: d("2025-06-01") }) as never, "2026-10-15");
    expect(p.admissao).toBe("2025-06-01");
    expect(p.periodos[0].limiteInicioGozo).toBe("2027-05-02");
  });

  test("contarAlertas separa vencidas de a vencer", () => {
    const vencida = montarPessoa(eliana() as never, "2027-02-10");
    const aVencer = montarPessoa(eliana() as never, "2026-12-15");
    expect(contarAlertas([vencida])).toEqual({ vencidas: 1, aVencer: 0 });
    expect(contarAlertas([aVencer])).toEqual({ vencidas: 0, aVencer: 1 });
  });
});

describe("GET /payroll/ferias — pagamento lançado", () => {
  const prog = { id: "pg1", aquisitivoInicio: d("2025-03-01"), gozoInicio: d("2026-12-02"), dias: 30, diasAbono: 0, status: "PROGRAMADA", observacao: null };
  const titulo = (o: Record<string, unknown> = {}) => ({ id: "t1", employeeId: "e1", periodStart: d("2026-12-02"), amount: "4633.68", dueDate: d("2026-11-30"), paymentDate: null, ...o });

  test("cada programação traz o título de pagamento lançado para o mesmo início de gozo", async () => {
    db.employee.findMany.mockResolvedValue([eliana({ feriasProgramadas: [prog] })]);
    db.payrollItem.findMany.mockResolvedValue([titulo(), titulo({ id: "t2", periodStart: d("2027-02-01") })]);
    const r = await request(app).get("/payroll/ferias");
    const g = r.body.pessoas[0].periodos.flatMap((p: { programacoes: unknown[] }) => p.programacoes)[0];
    expect(g.pagamento).toEqual({ id: "t1", valor: 4633.68, vencimento: "2026-11-30", pago: false, combinado: false, inicio: "2026-12-02", fim: "2026-12-02" });
    expect(db.payrollItem.findMany.mock.calls[0][0].where).toMatchObject({ type: "FERIAS", deletedAt: null, employeeId: { in: ["e1"] } });
  });

  test("combinado: true só para título em aberto de quem tem combinado vigente no mês do gozo (ou já recebeu o complemento)", async () => {
    db.employee.findMany.mockResolvedValue([eliana({ feriasProgramadas: [prog] })]);
    const pagamento = async () => {
      const r = await request(app).get("/payroll/ferias");
      return r.body.pessoas[0].periodos.flatMap((p: { programacoes: Array<{ pagamento: { combinado: boolean } }> }) => p.programacoes)[0].pagamento.combinado;
    };
    db.payrollItem.findMany.mockResolvedValue([titulo()]);
    vi.mocked(mapaCombinados).mockResolvedValueOnce(new Map([["e1", 6000]]));
    expect(await pagamento()).toBe(true);
    expect(vi.mocked(mapaCombinados)).toHaveBeenLastCalledWith(2026, 12, ["e1"]);
    // Sem combinado vigente, mas já somado: continua oferecendo (para recalcular ou desfazer).
    db.payrollItem.findMany.mockResolvedValue([titulo({ details: { origemValor: "FERIAS_COMBINADO", complemento: 100 } })]);
    expect(await pagamento()).toBe(true);
    // Pago: nunca.
    db.payrollItem.findMany.mockResolvedValue([titulo({ paymentDate: d("2026-11-30") })]);
    vi.mocked(mapaCombinados).mockResolvedValueOnce(new Map([["e1", 6000]]));
    expect(await pagamento()).toBe(false);
  });

  test("pago quando o título tem data de pagamento; sem título, nulo; sem programação, nem consulta", async () => {
    db.employee.findMany.mockResolvedValue([eliana({ feriasProgramadas: [prog] })]);
    db.payrollItem.findMany.mockResolvedValue([titulo({ paymentDate: d("2026-11-30") })]);
    const pago = await request(app).get("/payroll/ferias");
    expect(pago.body.pessoas[0].periodos.flatMap((p: { programacoes: Array<{ pagamento: { pago: boolean } }> }) => p.programacoes)[0].pagamento.pago).toBe(true);

    db.payrollItem.findMany.mockResolvedValue([]);
    const sem = await request(app).get("/payroll/ferias");
    expect(sem.body.pessoas[0].periodos.flatMap((p: { programacoes: Array<{ pagamento: unknown }> }) => p.programacoes)[0].pagamento).toBeNull();

    db.payrollItem.findMany.mockClear();
    db.employee.findMany.mockResolvedValue([eliana()]);
    await request(app).get("/payroll/ferias");
    expect(db.payrollItem.findMany).not.toHaveBeenCalled();
  });
});

describe("direito a férias chegando", () => {
  test("conta só os períodos em aquisição que se completam dentro da janela de 90 dias", () => {
    const longe = montarPessoa(eliana() as never, "2026-10-15");
    const perto = montarPessoa(eliana() as never, "2026-12-15");
    expect(contarDireitoChegando([longe])).toBe(0);
    expect(contarDireitoChegando([perto])).toBe(1);
    expect(contarDireitoChegando([longe, perto])).toBe(1);
    expect(contarDireitoChegando([longe], 200)).toBe(1);
  });

  const preProgramada = (dias: number) => ({ id: "pp", aquisitivoInicio: d("2026-08-01"), gozoInicio: d("2027-09-14"), dias, diasAbono: 0, status: "PROGRAMADA", observacao: null });
  test("só deixa de avisar quem já pré-programou todos os dias; sobra de saldo continua no alerta", () => {
    const hoje = "2026-12-15"; // faltam 228 dias para o direito nascer: usa janela larga
    const inteiro = montarPessoa(eliana({ admissionDate: d("2026-08-01"), feriasProgramadas: [preProgramada(30)] }) as never, hoje);
    const parcial = montarPessoa(eliana({ admissionDate: d("2026-08-01"), feriasProgramadas: [preProgramada(14)] }) as never, hoje);
    const nenhum = montarPessoa(eliana({ admissionDate: d("2026-08-01") }) as never, hoje);
    expect(contarDireitoChegando([inteiro], 365)).toBe(0);
    expect(contarDireitoChegando([parcial], 365)).toBe(1);
    expect(contarDireitoChegando([nenhum], 365)).toBe(1);
  });

  test("pré-programação que passa do concessivo vira alerta de prazo estourado", () => {
    // período 01/08/2026–31/07/2027, concessivo até 31/07/2028; férias de 30 dias começando em 20/07/2028 terminam depois
    const fora = { ...preProgramada(30), gozoInicio: d("2028-07-20") };
    const p = montarPessoa(eliana({ admissionDate: d("2026-08-01"), feriasProgramadas: [fora] }) as never, "2026-10-15");
    expect(p.periodos[0].situacao).toBe("EM_AQUISICAO");
    expect(p.periodos[0].foraDoPrazo).toBe(true);
    expect(p.periodos[0].nivel).toBe("perigo");
    expect(contarAlertas([p]).vencidas).toBe(1);
  });
});

describe("POST /payroll/ferias", () => {
  const corpo = { employeeId: "e1", aquisitivoInicio: "2025-03-01", gozoInicio: "2026-12-01", dias: 30 };

  test("sem sessão recusa", async () => {
    (getSessionUser as unknown as ReturnType<typeof vi.fn>).mockResolvedValue(null);
    expect((await request(app).post("/payroll/ferias").send(corpo)).status).toBe(401);
  });

  test("programa e audita", async () => {
    const r = await request(app).post("/payroll/ferias").send(corpo);
    expect(r.status).toBe(201);
    expect(db.feriasProgramacao.create.mock.calls[0][0].data).toMatchObject({ employeeId: "e1", dias: 30, status: "PROGRAMADA", createdById: "u1" });
    expect(auditLog).toHaveBeenCalledWith(expect.objectContaining({ action: "SCHEDULE_VACATION", entityId: "f1" }));
  });

  test("período em aquisição: recusa data antes da liberação e aceita a pré-programação depois dela", async () => {
    db.employee.findFirst.mockResolvedValue(eliana({ admissionDate: d("2026-08-01") }));
    const antes = await request(app).post("/payroll/ferias").send({ ...corpo, aquisitivoInicio: "2026-08-01", gozoInicio: "2026-12-01" });
    expect(antes.status).toBe(400);
    expect(antes.body.message).toMatch(/depois do fim do período aquisitivo/);
    const depois = await request(app).post("/payroll/ferias").send({ ...corpo, aquisitivoInicio: "2026-08-01", gozoInicio: "2027-09-14" });
    expect(depois.status).toBe(201);
    expect(db.feriasProgramacao.create.mock.calls[0][0].data.status).toBe("PROGRAMADA");
  });

  test("período em aquisição não pode ser dado como gozado, nem sem datas", async () => {
    db.employee.findFirst.mockResolvedValue(eliana({ admissionDate: d("2026-08-01") }));
    const semDatas = await request(app).post("/payroll/ferias").send({ employeeId: "e1", aquisitivoInicio: "2026-08-01", semDatas: true });
    expect(semDatas.status).toBe(400);
    expect(semDatas.body.message).toMatch(/ainda não terminou/);
    const gozada = await request(app).post("/payroll/ferias").send({ ...corpo, aquisitivoInicio: "2026-08-01", gozoInicio: "2027-09-14", status: "GOZADA" });
    expect(gozada.status).toBe(400);
  });

  test("recusa início de gozo antes do fim do aquisitivo", async () => {
    const r = await request(app).post("/payroll/ferias").send({ ...corpo, gozoInicio: "2026-02-01" });
    expect(r.status).toBe(400);
  });

  test("recusa mais dias do que o período tem a programar", async () => {
    db.employee.findFirst.mockResolvedValue(eliana({
      feriasProgramadas: [{ id: "x", aquisitivoInicio: d("2025-03-01"), gozoInicio: d("2026-11-01"), dias: 20, diasAbono: 0, status: "PROGRAMADA", observacao: null }],
    }));
    const r = await request(app).post("/payroll/ferias").send({ ...corpo, dias: 15 });
    expect(r.status).toBe(400);
    expect(r.body.message).toMatch(/10 dia/);
  });

  test("abono de até 10 dias soma ao total", async () => {
    expect((await request(app).post("/payroll/ferias").send({ ...corpo, dias: 20, diasAbono: 10 })).status).toBe(201);
    expect((await request(app).post("/payroll/ferias").send({ ...corpo, dias: 20, diasAbono: 11 })).status).toBe(400);
  });

  test("recusa período inventado, parte curta demais, data impossível e dias fracionados", async () => {
    expect((await request(app).post("/payroll/ferias").send({ ...corpo, aquisitivoInicio: "2025-04-01" })).status).toBe(400);
    expect((await request(app).post("/payroll/ferias").send({ ...corpo, dias: 3 })).status).toBe(400);
    expect((await request(app).post("/payroll/ferias").send({ ...corpo, gozoInicio: "2026-02-31" })).status).toBe(400);
    expect((await request(app).post("/payroll/ferias").send({ ...corpo, dias: 10.5 })).status).toBe(400);
    expect(db.feriasProgramacao.create).not.toHaveBeenCalled();
  });

  test("período que a ficha de registro já mostra como gozado não aceita nova programação", async () => {
    db.employee.findFirst.mockResolvedValue(eliana({
      feriasRegistradas: [{ aquisitivoInicio: d("2025-03-01"), gozoInicio: d("2026-04-01"), gozoFim: d("2026-04-30") }],
    }));
    const r = await request(app).post("/payroll/ferias").send(corpo);
    expect(r.status).toBe(400);
    expect(r.body.message).toMatch(/ficha de registro/);
  });

  test("funcionário que não é CLT ativo dá 404", async () => {
    db.employee.findFirst.mockResolvedValue(null);
    expect((await request(app).post("/payroll/ferias").send(corpo)).status).toBe(404);
  });
});

describe("POST /payroll/ferias — sobreposição e gozada no futuro", () => {
  const outra = { id: "x", aquisitivoInicio: d("2025-03-01"), gozoInicio: d("2026-12-01"), dias: 15, diasAbono: 0, status: "PROGRAMADA", observacao: null };
  test("recusa datas que batem com outras férias da pessoa", async () => {
    db.employee.findFirst.mockResolvedValue(eliana({ feriasProgramadas: [outra] }));
    const r = await request(app).post("/payroll/ferias").send({ employeeId: "e1", aquisitivoInicio: "2025-03-01", gozoInicio: "2026-12-10", dias: 15 });
    expect(r.status).toBe(400);
    expect(r.body.message).toMatch(/batem com outras férias/);
    const ok = await request(app).post("/payroll/ferias").send({ employeeId: "e1", aquisitivoInicio: "2025-03-01", gozoInicio: "2026-12-16", dias: 15 });
    expect(ok.status).toBe(201);
  });
  test("recusa marcar como gozadas férias que ainda não começaram", async () => {
    const r = await request(app).post("/payroll/ferias").send({ employeeId: "e1", aquisitivoInicio: "2025-03-01", gozoInicio: "2026-12-01", dias: 30, status: "GOZADA" });
    expect(r.status).toBe(400);
  });
});

describe("POST /payroll/ferias — regras de divisão e prazo", () => {
  const base = { employeeId: "e1", aquisitivoInicio: "2025-03-01" };
  const parte = (id: string, inicio: string, dias: number) => ({ id, aquisitivoInicio: d("2025-03-01"), gozoInicio: d(inicio), dias, diasAbono: 0, status: "PROGRAMADA", observacao: null });

  test("trava a linha do funcionário antes de gravar", async () => {
    await request(app).post("/payroll/ferias").send({ ...base, gozoInicio: "2026-12-01", dias: 30 });
    expect(db.$transaction).toHaveBeenCalledTimes(1);
    expect(db.$queryRaw).toHaveBeenCalledTimes(1);
  });
  test("não deixa sobrar menos de 5 dias", async () => {
    const r = await request(app).post("/payroll/ferias").send({ ...base, gozoInicio: "2026-12-01", dias: 26 });
    expect(r.status).toBe(400);
    expect(r.body.message).toMatch(/Sobrariam 4 dias/);
  });
  test("aceita parte menor que 5 dias só quando é tudo o que sobra", async () => {
    db.employee.findFirst.mockResolvedValue(eliana({ feriasProgramadas: [parte("x", "2026-11-01", 26)] }));
    const ok = await request(app).post("/payroll/ferias").send({ ...base, gozoInicio: "2026-12-10", dias: 4 });
    expect(ok.status).toBe(201);
    db.employee.findFirst.mockResolvedValue(eliana({ feriasProgramadas: [parte("x", "2026-11-01", 20)] }));
    const sobra = await request(app).post("/payroll/ferias").send({ ...base, gozoInicio: "2026-12-10", dias: 4 });
    expect(sobra.status).toBe(400);
  });
  test("no máximo 3 partes", async () => {
    db.employee.findFirst.mockResolvedValue(eliana({ feriasProgramadas: [parte("a", "2026-11-01", 14), parte("b", "2026-12-01", 5), parte("c", "2027-01-05", 5)] }));
    const r = await request(app).post("/payroll/ferias").send({ ...base, gozoInicio: "2027-02-01", dias: 6 });
    expect(r.status).toBe(400);
    expect(r.body.message).toMatch(/no máximo 3 partes/);
  });
  test("ao dividir, uma das partes precisa ter 14 dias", async () => {
    db.employee.findFirst.mockResolvedValue(eliana({ feriasProgramadas: [parte("a", "2026-11-01", 10)] }));
    const r = await request(app).post("/payroll/ferias").send({ ...base, gozoInicio: "2026-12-10", dias: 20 });
    expect(r.status).toBe(201);
    db.employee.findFirst.mockResolvedValue(eliana({ feriasProgramadas: [parte("a", "2026-11-01", 15), parte("b", "2026-12-20", 5)] }));
    const ok = await request(app).post("/payroll/ferias").send({ ...base, gozoInicio: "2027-01-20", dias: 10 });
    expect(ok.status).toBe(201);
  });
  test("recusa data de início a mais de 2 anos e situação inválida", async () => {
    expect((await request(app).post("/payroll/ferias").send({ ...base, gozoInicio: "9999-12-31", dias: 30 })).status).toBe(400);
    expect((await request(app).post("/payroll/ferias").send({ ...base, gozoInicio: "2026-12-01", dias: 30, status: "CANCELADA" })).status).toBe(400);
  });
  test("ficha com gozo parcial abate só os dias dela; o resto continua programável", async () => {
    db.employee.findFirst.mockResolvedValue(eliana({
      feriasRegistradas: [{ aquisitivoInicio: d("2025-03-01"), gozoInicio: d("2026-04-01"), gozoFim: d("2026-04-10"), abonoInicio: null, abonoFim: null }],
    }));
    const r = await request(app).post("/payroll/ferias").send({ ...base, gozoInicio: "2026-12-01", dias: 20 });
    expect(r.status).toBe(201);
    const demais = await request(app).post("/payroll/ferias").send({ ...base, gozoInicio: "2026-12-01", dias: 30 });
    expect(demais.status).toBe(400);
  });
  test("ficha sem datas de gozo não quita o período", async () => {
    db.employee.findFirst.mockResolvedValue(eliana({
      feriasRegistradas: [{ aquisitivoInicio: d("2025-03-01"), gozoInicio: null, gozoFim: null, abonoInicio: null, abonoFim: null }],
    }));
    expect((await request(app).post("/payroll/ferias").send({ ...base, gozoInicio: "2026-12-01", dias: 30 })).status).toBe(201);
  });
});

describe("POST /payroll/ferias/parcelado", () => {
  const base = { employeeId: "e1", aquisitivoInicio: "2025-03-01" };
  const enviar = (corpo: Record<string, unknown>) => request(app).post("/payroll/ferias/parcelado").send({ ...base, ...corpo });
  test("grava as partes juntas e audita cada uma", async () => {
    db.feriasProgramacao.create.mockResolvedValueOnce({ id: "p1" }).mockResolvedValueOnce({ id: "p2" });
    const r = await enviar({ partes: [{ gozoInicio: "2026-12-01", dias: 14 }, { gozoInicio: "2027-01-12", dias: 16 }] });
    expect(r.status).toBe(201);
    expect(r.body.ids).toEqual(["p1", "p2"]);
    expect(db.feriasProgramacao.create).toHaveBeenCalledTimes(2);
    expect(auditLog).toHaveBeenCalledTimes(2);
  });
  test("exige de 2 a 3 partes e sessão", async () => {
    expect((await enviar({ partes: [{ gozoInicio: "2026-12-01", dias: 30 }] })).status).toBe(400);
    const quatro = ["2026-12-01", "2027-01-12", "2027-02-02", "2027-02-16"].map((gozoInicio) => ({ gozoInicio, dias: 5 }));
    expect((await enviar({ partes: quatro })).status).toBe(400);
    (getSessionUser as unknown as ReturnType<typeof vi.fn>).mockResolvedValue(null);
    expect((await enviar({ partes: [{ gozoInicio: "2026-12-01", dias: 14 }, { gozoInicio: "2027-01-12", dias: 16 }] })).status).toBe(401);
  });
  test("não grava nada quando a soma passa do saldo", async () => {
    const r = await enviar({ partes: [{ gozoInicio: "2026-12-01", dias: 20 }, { gozoInicio: "2027-01-12", dias: 20 }] });
    expect(r.status).toBe(400);
    expect(r.body.message).toMatch(/a programar/);
    expect(db.feriasProgramacao.create).not.toHaveBeenCalled();
  });
  test("ao fechar o saldo, uma das partes precisa ter 14 dias", async () => {
    const r = await enviar({ partes: [{ gozoInicio: "2026-12-01", dias: 10 }, { gozoInicio: "2027-01-12", dias: 10 }, { gozoInicio: "2027-03-02", dias: 10 }] });
    expect(r.status).toBe(400);
    expect(r.body.message).toMatch(/pelo menos 14 dias/);
    expect(db.feriasProgramacao.create).not.toHaveBeenCalled();
  });
  test("partes que se sobrepõem são recusadas", async () => {
    const r = await enviar({ partes: [{ gozoInicio: "2026-12-01", dias: 14 }, { gozoInicio: "2026-12-10", dias: 16 }] });
    expect(r.status).toBe(400);
    expect(r.body.message).toMatch(/Parte 2: .*batem com outras férias/);
    expect(db.feriasProgramacao.create).not.toHaveBeenCalled();
  });
  test("as partes precisam fechar o saldo: não deixa sobrar dias que depois não fecham", async () => {
    const r = await enviar({ partes: [{ gozoInicio: "2026-12-01", dias: 10 }, { gozoInicio: "2027-01-12", dias: 10 }] });
    expect(r.status).toBe(400);
    expect(r.body.message).toMatch(/fechar o saldo.*restam 10 dias/);
    expect(db.feriasProgramacao.create).not.toHaveBeenCalled();
  });
  test("a recusa diz qual parte falhou (início em domingo na 2ª parte)", async () => {
    const r = await enviar({ partes: [{ gozoInicio: "2026-12-01", dias: 14 }, { gozoInicio: "2027-01-10", dias: 16 }] });
    expect(r.status).toBe(400);
    expect(r.body.message).toMatch(/^Parte 2: As férias não podem começar em 10\/01\/2027/);
  });
  test("aceita 3 partes (14 + 8 + 8)", async () => {
    db.feriasProgramacao.create.mockResolvedValueOnce({ id: "a" }).mockResolvedValueOnce({ id: "b" }).mockResolvedValueOnce({ id: "c" });
    const r = await enviar({ partes: [{ gozoInicio: "2026-12-01", dias: 14 }, { gozoInicio: "2027-01-12", dias: 8 }, { gozoInicio: "2027-02-16", dias: 8 }] });
    expect(r.status).toBe(201);
    expect(r.body.ids).toEqual(["a", "b", "c"]);
  });
  test("entradas malformadas dão 400, sem gravar", async () => {
    for (const partes of ["x", { a: 1 }, [null, null], [{ gozoInicio: "2026-12-01", dias: 14.5 }, { gozoInicio: "2027-01-12", dias: 16 }], [{ gozoInicio: "31/12/2026", dias: 14 }, { gozoInicio: "2027-01-12", dias: 16 }]]) {
      const r = await enviar({ partes });
      expect(r.status).toBe(400);
    }
    expect(db.feriasProgramacao.create).not.toHaveBeenCalled();
  });
  test("o abono fica na primeira parte e entra na conta do saldo", async () => {
    db.feriasProgramacao.create.mockResolvedValueOnce({ id: "p1" }).mockResolvedValueOnce({ id: "p2" });
    const r = await enviar({ diasAbono: 10, partes: [{ gozoInicio: "2026-12-01", dias: 14 }, { gozoInicio: "2027-01-12", dias: 6 }] });
    expect(r.status).toBe(201);
    expect(db.feriasProgramacao.create.mock.calls[0][0].data.diasAbono).toBe(10);
    expect(db.feriasProgramacao.create.mock.calls[1][0].data.diasAbono).toBe(0);
  });
});

describe("POST /payroll/ferias — já gozado, sem datas", () => {
  test("quita o saldo do período como GOZADA, sem data de início", async () => {
    const r = await request(app).post("/payroll/ferias").send({ employeeId: "e1", aquisitivoInicio: "2025-03-01", semDatas: true });
    expect(r.status).toBe(201);
    expect(db.feriasProgramacao.create.mock.calls[0][0].data).toMatchObject({ gozoInicio: null, dias: 30, status: "GOZADA", diasAbono: 0 });
  });
  test("recusa período sem saldo e período em aquisição", async () => {
    db.employee.findFirst.mockResolvedValue(eliana({
      feriasProgramadas: [{ id: "x", aquisitivoInicio: d("2025-03-01"), gozoInicio: null, dias: 30, diasAbono: 0, status: "GOZADA", observacao: null }],
    }));
    expect((await request(app).post("/payroll/ferias").send({ employeeId: "e1", aquisitivoInicio: "2025-03-01", semDatas: true })).status).toBe(400);
    db.employee.findFirst.mockResolvedValue(eliana({ admissionDate: d("2026-08-01") }));
    expect((await request(app).post("/payroll/ferias").send({ employeeId: "e1", aquisitivoInicio: "2026-08-01", semDatas: true })).status).toBe(400);
  });
});

describe("PATCH e DELETE /payroll/ferias/:id", () => {
  const gravada = { id: "f1", employeeId: "e1", aquisitivoInicio: d("2025-03-01"), gozoInicio: d("2026-10-01"), dias: 30, diasAbono: 0, status: "PROGRAMADA", observacao: null };

  test("marcar como gozada não conta os próprios dias duas vezes", async () => {
    db.feriasProgramacao.findUnique.mockResolvedValue(gravada);
    db.employee.findFirst.mockResolvedValue(eliana({ feriasProgramadas: [gravada] }));
    const r = await request(app).patch("/payroll/ferias/f1").send({ status: "GOZADA" });
    expect(r.status).toBe(200);
    expect(db.feriasProgramacao.update.mock.calls[0][0].data.status).toBe("GOZADA");
  });

  test("editar datas ignora a própria linha e o histórico da ficha que chegou depois", async () => {
    db.feriasProgramacao.findUnique.mockResolvedValue(gravada);
    db.employee.findFirst.mockResolvedValue(eliana({
      feriasProgramadas: [gravada],
      feriasRegistradas: [{ aquisitivoInicio: d("2025-03-01"), gozoInicio: d("2026-04-01"), gozoFim: d("2026-04-30"), abonoInicio: null, abonoFim: null }],
    }));
    const r = await request(app).patch("/payroll/ferias/f1").send({ status: "GOZADA" });
    expect(r.status).toBe(200);
  });

  test("PATCH com situação inválida é recusado", async () => {
    db.feriasProgramacao.findUnique.mockResolvedValue(gravada);
    db.employee.findFirst.mockResolvedValue(eliana({ feriasProgramadas: [gravada] }));
    expect((await request(app).patch("/payroll/ferias/f1").send({ status: "CANCELADA" })).status).toBe(400);
    expect(db.feriasProgramacao.update).not.toHaveBeenCalled();
  });

  test("programação inexistente dá 404", async () => {
    db.feriasProgramacao.findUnique.mockResolvedValue(null);
    expect((await request(app).patch("/payroll/ferias/zz").send({ status: "GOZADA" })).status).toBe(404);
    expect((await request(app).delete("/payroll/ferias/zz")).status).toBe(404);
  });

  test("cancelar remove e audita", async () => {
    db.feriasProgramacao.findUnique.mockResolvedValue(gravada);
    const r = await request(app).delete("/payroll/ferias/f1");
    expect(r.status).toBe(200);
    expect(db.feriasProgramacao.delete).toHaveBeenCalledWith({ where: { id: "f1" } });
    expect(auditLog).toHaveBeenCalledWith(expect.objectContaining({ action: "CANCEL_VACATION" }));
  });
});

describe("dias vedados para começar as férias", () => {
  const base = { employeeId: "e1", aquisitivoInicio: "2025-03-01", dias: 30 };

  test("recusa início em sábado, domingo, feriado e nos 2 dias antes de feriado", async () => {
    for (const gozoInicio of ["2026-12-05", "2026-12-06", "2026-11-20", "2026-12-23"]) {
      const r = await request(app).post("/payroll/ferias").send({ ...base, gozoInicio });
      expect(r.status, gozoInicio).toBe(400);
      expect(r.body.message).toMatch(/não podem começar em/);
    }
    expect(db.feriasProgramacao.create).not.toHaveBeenCalled();
  });

  test("aceita segunda-feira comum", async () => {
    const r = await request(app).post("/payroll/ferias").send({ ...base, gozoInicio: "2026-12-07" });
    expect(r.status).toBe(201);
  });

  // Registrar a data REAL de quem já saiu (a escala mostra que saiu): a regra do art. 134, § 3º vale para combinar
  // datas futuras, não para o que já começou. Com "hoje" em 15/10/2026, sábado 08/08/2026 já passou.
  test("data que já começou (hoje ou antes) não é bloqueada: é o registro do que aconteceu", async () => {
    for (const gozoInicio of ["2026-08-08", "2026-10-15"]) { // sábado passado e o próprio dia de hoje (quinta, sem bloqueio nenhum)
      const r = await request(app).post("/payroll/ferias").send({ ...base, gozoInicio, dias: 30 });
      expect(r.status, gozoInicio).toBe(201);
    }
  });

  test("ao editar a programação para a data real que já começou (sábado 08/08 passou), a edição vale", async () => {
    const gravada = { id: "f1", employeeId: "e1", aquisitivoInicio: d("2025-03-01"), gozoInicio: d("2026-08-03"), dias: 30, diasAbono: 0, status: "PROGRAMADA", observacao: null };
    db.feriasProgramacao.findUnique.mockResolvedValue(gravada);
    db.employee.findFirst.mockResolvedValue(eliana({ feriasProgramadas: [gravada] }));
    const r = await request(app).patch("/payroll/ferias/f1").send({ gozoInicio: "2026-08-08" });
    expect(r.status).toBe(200);
    expect(db.feriasProgramacao.update.mock.calls[0][0].data.gozoInicio).toEqual(d("2026-08-08"));
  });

  test("editar para uma data FUTURA em dia vedado continua recusado", async () => {
    const gravada = { id: "f1", employeeId: "e1", aquisitivoInicio: d("2025-03-01"), gozoInicio: d("2026-12-07"), dias: 30, diasAbono: 0, status: "PROGRAMADA", observacao: null };
    db.feriasProgramacao.findUnique.mockResolvedValue(gravada);
    db.employee.findFirst.mockResolvedValue(eliana({ feriasProgramadas: [gravada] }));
    const r = await request(app).patch("/payroll/ferias/f1").send({ gozoInicio: "2026-12-05" });
    expect(r.status).toBe(400);
    expect(r.body.message).toMatch(/não podem começar em/);
  });

  test("data FUTURA continua bloqueada (planejamento)", async () => {
    const r = await request(app).post("/payroll/ferias").send({ ...base, gozoInicio: "2026-12-05", dias: 30 });
    expect(r.status).toBe(400);
  });

  test("férias já gozadas (histórico) não passam pela regra", async () => {
    const r = await request(app).post("/payroll/ferias").send({ ...base, gozoInicio: "2026-08-08", dias: 30, status: "GOZADA" });
    expect(r.status).toBe(201);
  });

  test("a lista traz os feriados e o setor de cada pessoa", async () => {
    db.employee.findMany.mockResolvedValue([eliana({ sector: "Cozinha" })]);
    const r = await request(app).get("/payroll/ferias");
    expect(r.body.pessoas[0].setor).toBe("Cozinha");
    expect(r.body.feriados["2026-12-25"]).toBe("Natal");
  });
});

describe("repouso lido da escala", () => {
  const tercas = ["2026-09-01", "2026-09-08", "2026-09-15", "2026-09-22", "2026-09-29"].map(d);
  const base = { employeeId: "e1", aquisitivoInicio: "2025-03-01", dias: 30 };

  test("quem folga às terças pode começar no sábado, mas não na segunda", async () => {
    db.employee.findFirst.mockResolvedValue(eliana({ scheduleDays: tercas.map((date) => ({ date })) }));
    const ok = await request(app).post("/payroll/ferias").send({ ...base, gozoInicio: "2026-12-05" }); // sábado
    expect(ok.status).toBe(201);
    const nao = await request(app).post("/payroll/ferias").send({ ...base, gozoInicio: "2026-12-07" }); // segunda: 1 dia antes do repouso
    expect(nao.status).toBe(400);
    expect(nao.body.message).toMatch(/repouso semanal/);
  });

  test("a lista informa o repouso e se veio da escala", async () => {
    db.employee.findMany.mockResolvedValue([eliana({ scheduleDays: tercas.map((date) => ({ date })) }), eliana({ id: "e3" })]);
    const r = await request(app).get("/payroll/ferias");
    expect(r.body.pessoas[0]).toMatchObject({ repousoSemanal: [2], repousoPelaEscala: true });
    expect(r.body.pessoas[1]).toMatchObject({ repousoSemanal: [0], repousoPelaEscala: false });
  });
});

describe("repouso de dois dias a partir da 5×2 no Pateo (01/12/2026)", () => {
  // Folga às segundas e às terças por 5 semanas: o padrão de quem já está no 5×2.
  const segundasETercas = ["2026-12-21", "2026-12-22", "2026-12-28", "2026-12-29", "2027-01-04", "2027-01-05",
    "2027-01-11", "2027-01-12", "2027-01-18", "2027-01-19"].map((s) => ({ date: d(s) }));

  test("a partir de 01/12/2026 lê os dois dias, mesmo com o cadastro ainda em 6×1", () => {
    const p = montarPessoa(eliana({ scheduleRegime: "SEIS_POR_UM", scheduleDays: segundasETercas }) as never, "2027-01-20");
    expect(p).toMatchObject({ repousoSemanal: [1, 2], repousoPelaEscala: true });
  });

  test("antes da data, o 6×1 do cadastro ainda procura um dia só", () => {
    const p = montarPessoa(eliana({ scheduleRegime: "SEIS_POR_UM", scheduleDays: segundasETercas }) as never, "2026-11-30");
    expect(p.repousoPelaEscala).toBe(false);
  });
});

describe("carregarFerias sem a escala (Dashboard)", () => {
  test("só lê as folgas quando a escala é pedida", async () => {
    await carregarFerias("2026-10-15");
    expect(db.employee.findMany.mock.calls[0][0].select.scheduleDays).toBeDefined();
    db.employee.findMany.mockClear();
    const pessoas = await carregarFerias("2026-10-15", { comEscala: false });
    expect(db.employee.findMany.mock.calls[0][0].select.scheduleDays).toBeUndefined();
    expect(pessoas[0].repousoSemanal).toEqual([0]); // sem escala, o repouso é o padrão
  });
});

describe("aviso por escrito das datas (avisado)", () => {
  const gravada = { id: "f1", employeeId: "e1", aquisitivoInicio: d("2025-03-01"), gozoInicio: d("2026-12-07"), dias: 30, diasAbono: 0, status: "PROGRAMADA", observacao: null, avisadoEm: null, avisadoPorId: null };

  test("marcar grava a data e quem marcou, e audita", async () => {
    db.feriasProgramacao.findUnique.mockResolvedValue(gravada);
    const r = await request(app).post("/payroll/ferias/f1/avisado").send({ avisado: true });
    expect(r.status).toBe(200);
    const dados = db.feriasProgramacao.update.mock.calls[0][0].data;
    expect(dados.avisadoEm).toBeInstanceOf(Date);
    expect(dados.avisadoPorId).toBe("u1");
    expect(r.body.avisadoEm).toEqual(expect.any(String));
    expect(auditLog).toHaveBeenCalledWith(expect.objectContaining({ action: "NOTIFY_VACATION", entityId: "f1" }));
  });

  test("marcar de novo não troca a data nem quem marcou", async () => {
    const antes = new Date("2026-10-01T12:00:00.000Z");
    db.feriasProgramacao.findUnique.mockResolvedValue({ ...gravada, avisadoEm: antes, avisadoPorId: "u9" });
    await request(app).post("/payroll/ferias/f1/avisado").send({ avisado: true });
    const dados = db.feriasProgramacao.update.mock.calls[0][0].data;
    expect(dados.avisadoEm).toBe(antes);
    expect(dados.avisadoPorId).toBe("u9");
  });

  test("desmarcar limpa a data e quem marcou", async () => {
    db.feriasProgramacao.findUnique.mockResolvedValue({ ...gravada, avisadoEm: new Date(), avisadoPorId: "u9" });
    const r = await request(app).post("/payroll/ferias/f1/avisado").send({ avisado: false });
    expect(r.status).toBe(200);
    expect(db.feriasProgramacao.update.mock.calls[0][0].data).toEqual({ avisadoEm: null, avisadoPorId: null });
    expect(auditLog).toHaveBeenCalledWith(expect.objectContaining({ action: "UNDO_NOTIFY_VACATION" }));
  });

  test("recusa corpo sem avisado, férias já gozadas e programação inexistente", async () => {
    db.feriasProgramacao.findUnique.mockResolvedValue(gravada);
    expect((await request(app).post("/payroll/ferias/f1/avisado").send({})).status).toBe(400);
    expect((await request(app).post("/payroll/ferias/f1/avisado").send({ avisado: "sim" })).status).toBe(400);
    db.feriasProgramacao.findUnique.mockResolvedValue({ ...gravada, status: "GOZADA" });
    expect((await request(app).post("/payroll/ferias/f1/avisado").send({ avisado: true })).status).toBe(400);
    db.feriasProgramacao.findUnique.mockResolvedValue(null);
    expect((await request(app).post("/payroll/ferias/zz/avisado").send({ avisado: true })).status).toBe(404);
    expect(db.feriasProgramacao.update).not.toHaveBeenCalled();
  });

  test("sem sessão é 401", async () => {
    (getSessionUser as unknown as ReturnType<typeof vi.fn>).mockResolvedValue(null);
    expect((await request(app).post("/payroll/ferias/f1/avisado").send({ avisado: true })).status).toBe(401);
  });

  test("mudar a data apaga o aviso; mudar só a observação mantém", async () => {
    const avisada = { ...gravada, avisadoEm: new Date("2026-10-01T12:00:00.000Z"), avisadoPorId: "u9" };
    db.feriasProgramacao.findUnique.mockResolvedValue(avisada);
    db.employee.findFirst.mockResolvedValue(eliana({ feriasProgramadas: [avisada] }));
    await request(app).patch("/payroll/ferias/f1").send({ gozoInicio: "2026-12-14" });
    expect(db.feriasProgramacao.update.mock.calls[0][0].data).toMatchObject({ avisadoEm: null, avisadoPorId: null });
    db.feriasProgramacao.update.mockClear();
    await request(app).patch("/payroll/ferias/f1").send({ observacao: "combinado por telefone" });
    expect(db.feriasProgramacao.update.mock.calls[0][0].data).not.toHaveProperty("avisadoEm");
  });

  test("a lista devolve o aviso de cada programação", async () => {
    const avisada = { ...gravada, avisadoEm: new Date("2026-10-01T12:00:00.000Z") };
    db.employee.findMany.mockResolvedValue([eliana({ feriasProgramadas: [avisada] })]);
    const r = await request(app).get("/payroll/ferias");
    expect(r.body.pessoas[0].periodos[0].programacoes[0].avisadoEm).toBe("2026-10-01T12:00:00.000Z");
  });
});

describe("pedido do colaborador (solicitação)", () => {
  const pedido = { employeeId: "e1", aquisitivoInicio: "2025-03-01", inicio: "2026-12-14", dias: 15, diasAbono: 0, observacao: "  quer passar o Natal em família  " };
  const gravado = { id: "s1", employeeId: "e1", aquisitivoInicio: d("2025-03-01"), inicio: d("2026-12-14"), dias: 15, diasAbono: 0, observacao: "quer passar o Natal em família", createdAt: new Date("2026-10-20T12:00:00.000Z") };

  beforeEach(() => {
    db.feriasSolicitacao.findUnique.mockResolvedValue(null);
    db.feriasSolicitacao.upsert.mockResolvedValue(gravado);
  });

  test("registra o pedido (201), limpa a observação e audita", async () => {
    const r = await request(app).put("/payroll/ferias/solicitacao").send(pedido);
    expect(r.status).toBe(201);
    const arg = db.feriasSolicitacao.upsert.mock.calls[0][0];
    expect(arg.create).toMatchObject({ employeeId: "e1", dias: 15, diasAbono: 0, observacao: "quer passar o Natal em família", createdById: "u1" });
    expect(arg.where.employeeId_aquisitivoInicio.employeeId).toBe("e1");
    expect(auditLog).toHaveBeenCalledWith(expect.objectContaining({ action: "REGISTER_VACATION_REQUEST", entityId: "s1" }));
  });

  test("período em aquisição aceita o pedido, desde que a data seja depois da liberação", async () => {
    db.employee.findFirst.mockResolvedValue(eliana({ admissionDate: d("2026-08-01") }));
    const novo = { ...pedido, aquisitivoInicio: "2026-08-01" };
    const antes = await request(app).put("/payroll/ferias/solicitacao").send({ ...novo, inicio: "2027-06-01" });
    expect(antes.status).toBe(400);
    expect(antes.body.message).toMatch(/depois do fim do período aquisitivo/);
    const depois = await request(app).put("/payroll/ferias/solicitacao").send({ ...novo, inicio: "2027-09-14" });
    expect(depois.status).toBe(201);
  });

  test("trocar um pedido que já existe devolve 200 e audita a mudança com o valor anterior", async () => {
    db.feriasSolicitacao.findUnique.mockResolvedValue(gravado);
    const r = await request(app).put("/payroll/ferias/solicitacao").send({ ...pedido, inicio: "2027-01-11" });
    expect(r.status).toBe(200);
    expect(auditLog).toHaveBeenCalledWith(expect.objectContaining({ action: "UPDATE_VACATION_REQUEST", previousValue: expect.objectContaining({ inicio: "2026-12-14" }) }));
  });

  test("o pedido não passa pela regra de dia vedado: sábado, só o que a pessoa pediu", async () => {
    const r = await request(app).put("/payroll/ferias/solicitacao").send({ ...pedido, inicio: "2026-12-12" }); // sábado
    expect(r.status).toBe(201);
  });

  test("recusa pedido antes do fim do aquisitivo, período em aquisição, 31 dias, abono demais e data inválida", async () => {
    const manda = (extra: Record<string, unknown>) => request(app).put("/payroll/ferias/solicitacao").send({ ...pedido, ...extra });
    expect((await manda({ inicio: "2026-02-01" })).status).toBe(400);
    expect((await manda({ aquisitivoInicio: "2026-03-01" })).status).toBe(400); // período ainda em aquisição ou inexistente
    expect((await manda({ dias: 31 })).status).toBe(400);
    expect((await manda({ dias: 25, diasAbono: 10 })).status).toBe(400); // 35 dias no total
    expect((await manda({ diasAbono: 11 })).status).toBe(400);
    expect((await manda({ inicio: "2026-02-31" })).status).toBe(400);
    expect((await manda({ inicio: "9999-12-31" })).status).toBe(400);
    expect(db.feriasSolicitacao.upsert).not.toHaveBeenCalled();
  });

  test("sem sessão é 401 e sem funcionário é 400", async () => {
    expect((await request(app).put("/payroll/ferias/solicitacao").send({ ...pedido, employeeId: "" })).status).toBe(400);
    (getSessionUser as unknown as ReturnType<typeof vi.fn>).mockResolvedValue(null);
    expect((await request(app).put("/payroll/ferias/solicitacao").send(pedido)).status).toBe(401);
  });

  test("retirar o pedido remove e audita; pedido inexistente é 404", async () => {
    db.feriasSolicitacao.findUnique.mockResolvedValue(gravado);
    const r = await request(app).delete("/payroll/ferias/solicitacao/s1");
    expect(r.status).toBe(200);
    expect(db.feriasSolicitacao.delete).toHaveBeenCalledWith({ where: { id: "s1" } });
    expect(auditLog).toHaveBeenCalledWith(expect.objectContaining({ action: "CANCEL_VACATION_REQUEST" }));
    db.feriasSolicitacao.findUnique.mockResolvedValue(null);
    expect((await request(app).delete("/payroll/ferias/solicitacao/zz")).status).toBe(404);
  });

  test("a lista devolve o pedido dentro do período certo, com o último dia", async () => {
    db.employee.findMany.mockResolvedValue([eliana({ feriasSolicitadas: [gravado] })]);
    const r = await request(app).get("/payroll/ferias");
    expect(r.body.pessoas[0].periodos[0].solicitacao).toEqual({
      id: "s1", inicio: "2026-12-14", fim: "2026-12-28", dias: 15, diasAbono: 0, observacao: "quer passar o Natal em família", registradaEm: "2026-10-20T12:00:00.000Z",
    });
  });

  test("período sem pedido vem com solicitacao nula", async () => {
    const r = await request(app).get("/payroll/ferias");
    expect(r.body.pessoas[0].periodos[0].solicitacao).toBeNull();
  });
});
