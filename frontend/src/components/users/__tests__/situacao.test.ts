import { describe, expect, test } from "vitest";
import { contarPorFiltro, filtrosVisiveis } from "../filtroUsuarios";
import { quando, senhaTemporaria, situacaoDeAcesso } from "../situacao";

const AGORA = new Date(2026, 11, 3, 16, 0).getTime();
const as = (dia: number, hora: number, minuto = 0) => new Date(2026, 11, dia, hora, minuto).toISOString();
const base = { isActive: true, lockedUntil: null, activeSession: null, accessProblem: null };
const problema = (extra: object) => ({ wrongPasswords: 0, blockedTries: 0, sessionConflicts: 0, lastAt: as(3, 11, 45), lastKind: "senha" as const, ...extra });

describe("quando", () => {
  test("distingue hoje, ontem e datas anteriores", () => {
    expect(quando(as(3, 11, 45), AGORA)).toBe("hoje às 11:45");
    expect(quando(as(2, 9, 5), AGORA)).toBe("ontem às 09:05");
    expect(quando(as(1, 8, 0), AGORA)).toBe("em 01/12 às 08:00");
  });
});

describe("situacaoDeAcesso", () => {
  test("liberado quando não há nada impedindo", () => {
    expect(situacaoDeAcesso(base, AGORA).kind).toBe("liberado");
  });

  test("inativo vence qualquer outro estado", () => {
    expect(situacaoDeAcesso({ ...base, isActive: false, lockedUntil: as(3, 16, 10) }, AGORA).kind).toBe("inativo");
  });

  test("bloqueio em curso informa até quando", () => {
    const s = situacaoDeAcesso({ ...base, lockedUntil: as(3, 16, 10) }, AGORA);
    expect(s.kind).toBe("bloqueado");
    expect(s.rotulo).toBe("Bloqueado até 16:10");
  });

  test("conectado informa a última atividade", () => {
    const s = situacaoDeAcesso({ ...base, activeSession: { since: as(3, 15), lastActivityAt: as(3, 15, 58) } }, AGORA);
    expect(s.kind).toBe("conectado");
    expect(s.frase).toContain("hoje às 15:58");
  });

  test("bloqueio vencido sem nova entrada continua aparecendo", () => {
    const s = situacaoDeAcesso({ ...base, lockedUntil: as(3, 12), accessProblem: problema({ wrongPasswords: 5, blockedTries: 4 }) }, AGORA);
    expect(s.kind).toBe("nao-entrou");
    expect(s.frase).toContain("Ficou bloqueado");
    expect(s.frase).toContain("hoje às 11:45");
    expect(s.frase).toContain("pode tentar de novo");
  });

  test("senha errada sem chegar ao bloqueio", () => {
    const s = situacaoDeAcesso({ ...base, accessProblem: problema({ wrongPasswords: 2 }) }, AGORA);
    expect(s.frase).toContain("2 tentativas com senha errada");
  });

  test("barrado por sessão já aberta", () => {
    const s = situacaoDeAcesso({ ...base, accessProblem: problema({ sessionConflicts: 1, lastKind: "sessao" }) }, AGORA);
    expect(s.frase).toContain("já havia uma sessão aberta");
  });

  test("a tentativa mais recente é que explica o problema", () => {
    const s = situacaoDeAcesso({ ...base, accessProblem: problema({ wrongPasswords: 5, blockedTries: 2, sessionConflicts: 1, lastKind: "sessao" }) }, AGORA);
    expect(s.frase).toContain("já havia uma sessão aberta");
    expect(s.frase).not.toContain("Ficou bloqueado");
  });

  test("Admin Geral conectado pode forçar a entrada em outro aparelho", () => {
    const sessao = { since: as(3, 15), lastActivityAt: as(3, 15, 58) };
    expect(situacaoDeAcesso({ ...base, role: "ADMIN", activeSession: sessao }, AGORA).frase).toContain("encerrar esta sessão");
    expect(situacaoDeAcesso({ ...base, role: "ESTOQUISTA", activeSession: sessao }, AGORA).frase).toContain("não entra em outro aparelho");
  });
});

describe("senhaTemporaria", () => {
  test("atende a regra de senha, sem caracteres que se confundem, e não repete", () => {
    const geradas = Array.from({ length: 200 }, () => senhaTemporaria());
    for (const senha of geradas) {
      expect(senha).toHaveLength(10);
      expect(senha).toMatch(/[A-Za-z]/);
      expect(senha).toMatch(/\d/);
      expect(senha).not.toMatch(/[0O1lI]/);
    }
    expect(new Set(geradas).size).toBe(200);
  });
});

describe("senha temporária e tentativa de fora", () => {
  const conectado = { since: as(3, 15), lastActivityAt: as(3, 15, 50) }

  test("senha temporária vencida impede a entrada", () => {
    const s = situacaoDeAcesso({ ...base, mustChangePassword: true, temporaryPasswordExpiresAt: as(2, 10) }, AGORA)
    expect(s.rotulo).toBe("Senha temporária vencida")
    expect(s.kind).toBe("nao-entrou")
  })

  test("dentro do prazo ou já trocada não aparece como vencida", () => {
    expect(situacaoDeAcesso({ ...base, mustChangePassword: true, temporaryPasswordExpiresAt: as(4, 10) }, AGORA).kind).toBe("liberado")
    expect(situacaoDeAcesso({ ...base, mustChangePassword: false, temporaryPasswordExpiresAt: as(2, 10) }, AGORA).kind).toBe("liberado")
  })

  test("conectado com tentativa de outro aparelho avisa e entra em Com problema", () => {
    const user = { ...base, activeSession: conectado, accessProblem: problema({ lastKind: "sessao", sessionConflicts: 1 }) }
    const s = situacaoDeAcesso(user, AGORA)
    expect(s.kind).toBe("conectado")
    expect(s.alerta).toContain("senha certa")
    expect(contarPorFiltro([user as never])).toMatchObject({ conectado: 1, "nao-entrou": 1 })
  })

  test("quem só visualiza não vê filtros de conexão", () => {
    expect(filtrosVisiveis(false).map((f) => f.id)).toEqual(["ativos", "bloqueado", "inativo"])
  })
})
