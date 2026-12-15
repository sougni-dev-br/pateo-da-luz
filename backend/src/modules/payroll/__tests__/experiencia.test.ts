import { describe, expect, it } from "vitest";
import {
  avaliacaoSchema, contratoSchema, decidirAte, desfechoDo, indenizacaoAntecipada, marcoDoAviso, proximoPrazo, situacaoDoContrato, somarDias,
} from "../experiencia.js";

// Datas fictícias: 45 + 45 a partir de 17/09/2026.
const contrato = { inicio: "2026-09-17", dias1: 45, dias2: 45 };
const base = { ...contrato, hoje: "2026-11-30", decisoes: { 1: "PRORROGAR" as const }, desligamento: null, dispensado: false };

describe("somarDias", () => {
  it("conta o primeiro dia: 45 dias a partir de 17/09 terminam em 31/10", () => {
    expect(somarDias("2026-09-17", 45)).toBe("2026-10-31");
    expect(somarDias("2026-09-17", 90)).toBe("2026-12-15");
  });
});

describe("decidirAte", () => {
  it("fim em dia útil vale o próprio dia", () => {
    expect(decidirAte("2026-12-15")).toBe("2026-12-15");
  });
  it("fim no sábado antecipa para a sexta", () => {
    expect(decidirAte("2026-10-31")).toBe("2026-10-30");
  });
  it("fim em feriado antecipa para o dia útil anterior", () => {
    // 25/12/2026 é sexta-feira.
    expect(decidirAte("2026-12-25")).toBe("2026-12-24");
  });
});

describe("situacaoDoContrato", () => {
  it("na prorrogação, o prazo atual é o da etapa 2", () => {
    const s = situacaoDoContrato(base);
    expect(s).toMatchObject({ situacao: "DECIDIR", etapa: 2, fim: "2026-12-15", diasRestantes: 15, fim1: "2026-10-31", fim2: "2026-12-15" });
  });

  it("a partir de 30 dias do prazo de decisão pede decisão", () => {
    expect(situacaoDoContrato({ ...base, hoje: "2026-11-15" }).situacao).toBe("DECIDIR");
    expect(situacaoDoContrato({ ...base, hoje: "2026-11-14", decisoes: {} }).situacao).toBe("EM_ANDAMENTO");
    expect(situacaoDoContrato({ ...base, dias1: 90, dias2: 0, decisoes: {}, hoje: "2026-11-14" }).situacao).toBe("EM_ANDAMENTO");
    expect(situacaoDoContrato({ ...base, dias1: 90, dias2: 0, decisoes: {}, hoje: "2026-11-15" }).situacao).toBe("DECIDIR");
  });

  it("prazo final passado sem rescisão, com a pessoa trabalhando, vira prazo indeterminado", () => {
    expect(situacaoDoContrato({ ...base, hoje: "2026-12-16" })).toMatchObject({ situacao: "INDETERMINADO", etapa: 2 });
    expect(situacaoDoContrato({ ...base, hoje: "2026-12-16", decisoes: {} }).situacao).toBe("INDETERMINADO");
  });

  it("decisão registrada na última etapa encerra o alerta", () => {
    expect(situacaoDoContrato({ ...base, decisoes: { 2: "EFETIVAR" } }).situacao).toBe("EFETIVADO");
    expect(situacaoDoContrato({ ...base, decisoes: { 2: "ENCERRAR" } }).situacao).toBe("ENCERRAR");
  });

  it("decidir encerrar na primeira etapa mantém o prazo dela", () => {
    const s = situacaoDoContrato({ ...base, hoje: "2026-10-27", decisoes: { 1: "ENCERRAR" } });
    expect(s).toMatchObject({ situacao: "ENCERRAR", etapa: 1, fim: "2026-10-31" });
  });

  it("depois do último prazo com decisão de efetivar, fica efetivado", () => {
    expect(situacaoDoContrato({ ...base, hoje: "2026-12-27", decisoes: { 2: "EFETIVAR" } }).situacao).toBe("EFETIVADO");
  });

  it("passado o primeiro período sem ninguém dizer nada, segue para o último prazo", () => {
    const s = situacaoDoContrato({ ...base, hoje: "2026-11-02", decisoes: {} });
    expect(s).toMatchObject({ situacao: "EM_ANDAMENTO", etapa: 2, fim: "2026-12-15" });
    expect(marcoDoAviso(s, "2026-11-02")).toBeNull();
  });

  it("decidido não continuar no primeiro período e sem rescisão, vence na etapa 1", () => {
    const s = situacaoDoContrato({ ...base, hoje: "2026-11-02", decisoes: { 1: "ENCERRAR" } });
    expect(s).toMatchObject({ situacao: "VENCIDO", etapa: 1, fim: "2026-10-31" });
    expect(marcoDoAviso(s, "2026-11-02")).toBe("vencido");
  });

  it("sem prorrogação registrada, segue avisando até o prazo final", () => {
    const em = (hoje: string) => marcoDoAviso(situacaoDoContrato({ ...base, hoje, decisoes: {} }), hoje);
    expect(em("2026-11-14")).toBeNull();
    expect(em("2026-11-15")).toBe("30");
    expect(em("2026-11-30")).toBe("15");
    expect(em("2026-12-08")).toBe("7");
    expect(em("2026-12-15")).toBe("0");
  });

  it("prorrogar decidido antes do fim mantém a etapa 1, para poder voltar atrás", () => {
    expect(situacaoDoContrato({ ...base, hoje: "2026-10-27" })).toMatchObject({ situacao: "EM_ANDAMENTO", etapa: 1, decisao: "PRORROGAR" });
  });

  it("não continuar sem rescisão lembra perto do fim e vence se passar", () => {
    const decisoes = { 1: "PRORROGAR" as const, 2: "ENCERRAR" as const };
    const perto = situacaoDoContrato({ ...base, hoje: "2026-12-13", decisoes });
    expect(perto.situacao).toBe("ENCERRAR");
    expect(marcoDoAviso(perto, "2026-12-13")).toBe("7");
    expect(situacaoDoContrato({ ...base, hoje: "2026-12-16", decisoes }).situacao).toBe("VENCIDO");
  });

  it("sem prorrogação existe só a etapa 1", () => {
    const s = situacaoDoContrato({ ...base, dias1: 90, dias2: 0, decisoes: {} });
    expect(s).toMatchObject({ etapa: 1, fim: "2026-12-15", fim2: null });
  });

  it("prorrogação retirada do contrato não deixa a decisão antiga calar os lembretes", () => {
    const s = situacaoDoContrato({ ...base, dias2: 0, hoje: "2026-10-27" });
    expect(s).toMatchObject({ situacao: "DECIDIR", decisao: null, fim: "2026-10-31", fim2: null });
    expect(marcoDoAviso(s, "2026-10-27")).toBe("7");
  });

  it("desligado e dispensado saem dos alertas", () => {
    expect(situacaoDoContrato({ ...base, desligamento: "2026-10-18" }).situacao).toBe("DESLIGADO");
    expect(situacaoDoContrato({ ...base, dispensado: true }).situacao).toBe("DISPENSADO");
  });
});

describe("marcoDoAviso", () => {
  const s = (hoje: string) => marcoDoAviso(situacaoDoContrato({ ...base, hoje }), hoje);
  it("lembra a 30, 15 e 7 dias, no último dia e quando vence", () => {
    expect(s("2026-11-14")).toBeNull();
    expect(s("2026-11-15")).toBe("30");
    expect(s("2026-11-29")).toBe("30");
    expect(s("2026-11-30")).toBe("15");
    expect(s("2026-12-07")).toBe("15");
    expect(s("2026-12-08")).toBe("7");
    expect(s("2026-12-14")).toBe("7");
    expect(s("2026-12-15")).toBe("0");
    expect(s("2026-12-16")).toBe("vencido");
  });
  it("não avisa prazo vencido há mais de uma semana", () => {
    expect(s("2026-12-27")).toBeNull();
  });
});

describe("indenizacaoAntecipada (art. 479)", () => {
  it("é metade dos salários dos dias que faltam", () => {
    expect(indenizacaoAntecipada(2600, 15)).toBe(650);
  });
  it("sem salário ou sem dias não há estimativa", () => {
    expect(indenizacaoAntecipada(null, 15)).toBeNull();
    expect(indenizacaoAntecipada(2600, 0)).toBeNull();
  });
});

describe("contratoSchema", () => {
  const ok = { inicio: "2026-09-17", dias1: 45, dias2: 45 };
  it("aceita 45 + 45", () => {
    expect(contratoSchema.safeParse(ok).success).toBe(true);
  });
  it("recusa soma acima de 90 dias", () => {
    expect(contratoSchema.safeParse({ ...ok, dias2: 46 }).success).toBe(false);
  });
  it("recusa data que não existe no calendário", () => {
    expect(contratoSchema.safeParse({ ...ok, inicio: "2026-02-31" }).success).toBe(false);
  });
});

describe("avaliacaoSchema", () => {
  it("decisão exige comentário quando é encerrar", () => {
    expect(avaliacaoSchema.safeParse({ decisao: "ENCERRAR" }).success).toBe(false);
    expect(avaliacaoSchema.safeParse({ decisao: "ENCERRAR", comentario: "Faltas repetidas" }).success).toBe(true);
  });
  it("notas vão de 1 a 5", () => {
    expect(avaliacaoSchema.safeParse({ pontualidade: 6 }).success).toBe(false);
    expect(avaliacaoSchema.safeParse({ pontualidade: 5 }).success).toBe(true);
  });
});

describe("proximoPrazo", () => {
  const em = (hoje: string, extra: Partial<Parameters<typeof situacaoDoContrato>[0]> = {}) =>
    proximoPrazo(situacaoDoContrato({ ...base, decisoes: {}, hoje, ...extra }), hoje);

  it("no primeiro período é o fim dele, e informa o que vem depois", () => {
    expect(em("2026-10-27")).toMatchObject({ data: "2026-10-31", etapa: 1, decidirAte: "2026-10-30", faltam: 3, depois: "2026-12-15", ultimo: false });
  });
  it("passado o primeiro período sem decisão, é o último prazo", () => {
    expect(em("2026-11-30")).toMatchObject({ data: "2026-12-15", etapa: 2, faltam: 15, depois: null, ultimo: true });
    expect(em("2026-10-27", { dias2: 0 })).toMatchObject({ etapa: 1, ultimo: true, depois: null });
  });
  it("com o último prazo passado não há o que cumprir", () => {
    expect(em("2026-12-16")).toBeNull();
    expect(em("2026-11-02", { dias2: 0 })).toBeNull();
  });
  it("efetivado, desligado ou dispensado não têm prazo", () => {
    expect(em("2026-11-30", { decisoes: { 2: "EFETIVAR" } })).toBeNull();
    expect(em("2026-10-27", { desligamento: "2026-10-18" })).toBeNull();
    expect(em("2026-10-27", { dispensado: true })).toBeNull();
  });
  it("prorrogação já decidida leva o prazo para o último, lembrando a assinatura até o fim do primeiro período", () => {
    expect(em("2026-10-27", { decisoes: { 1: "PRORROGAR" } }))
      .toMatchObject({ data: "2026-12-15", etapa: 2, ultimo: true, depois: null, assinarAte: "2026-10-31", decidirAte: "2026-12-15" });
  });
  it("decidido não continuar não anuncia prazo seguinte", () => {
    expect(em("2026-10-27", { decisoes: { 1: "ENCERRAR" } })).toMatchObject({ data: "2026-10-31", depois: null });
  });
});

describe("desfechoDo", () => {
  const base = { fim1: "2026-10-31", fim2: "2026-12-15", motivo: null as string | null, rescisaoLancada: false };
  const saiu = (desligamento: string, extra: Partial<Parameters<typeof desfechoDo>[0]> = {}) =>
    desfechoDo({ ...base, situacao: "DESLIGADO", desligamento, ...extra });

  it("diz quando saiu em relação ao contrato e se a rescisão foi lançada", () => {
    expect(saiu("2026-10-20")).toEqual({ texto: "Saiu em 20/10/2026, durante o primeiro período, antes do fim.", rescisao: "PENDENTE" });
    expect(saiu("2026-11-20", { rescisaoLancada: true })).toEqual({ texto: "Saiu em 20/11/2026, durante a prorrogação, antes do fim.", rescisao: "LANCADA" });
    expect(saiu("2026-12-15")?.texto).toContain("no fim do contrato");
    expect(saiu("2026-12-30")?.texto).toContain("depois do fim do contrato, já por prazo indeterminado");
  });
  it("saída no último dia do primeiro período é o fim dele, não saída antecipada", () => {
    expect(saiu("2026-10-31")?.texto).toBe("Saiu em 31/10/2026, no fim do primeiro período.");
    expect(saiu("2026-10-30")?.texto).toBe("Saiu em 30/10/2026, no fim do primeiro período.");
    expect(saiu("2026-10-29")?.texto).toContain("durante o primeiro período, antes do fim");
  });
  it("sem prorrogação, o contrato inteiro é o primeiro período", () => {
    expect(saiu("2026-10-20", { fim2: null })?.texto).toContain("durante o contrato, antes do fim");
  });
  it("mostra o motivo quando há", () => {
    expect(saiu("2026-10-20", { motivo: " Pedido de demissão " })?.texto).toContain("Motivo: Pedido de demissão.");
  });
  it("quem passou do último prazo sem rescisão virou prazo indeterminado", () => {
    expect(desfechoDo({ ...base, situacao: "INDETERMINADO", desligamento: null }))
      .toEqual({ texto: "Passou do último prazo (15/12/2026) sem rescisão: o contrato virou por prazo indeterminado.", rescisao: null });
  });
  it("quem ainda tem prazo não tem desfecho", () => {
    expect(desfechoDo({ ...base, situacao: "DECIDIR", desligamento: null })).toBeNull();
  });
});
