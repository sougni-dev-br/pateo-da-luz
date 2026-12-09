// Regras puras da rotina que conclui cancelamentos registrados na SEFAZ e não gravados no PDV.
import { describe, expect, test } from "vitest";

import {
  desescapar, esperaDaReconciliacao, naVezDaReconciliacao, TENTATIVAS_DA_RECONCILIACAO,
} from "../emissao/cancelamento.service.js";

const MIN = 60_000;
const agora = Date.parse("2026-12-08T15:00:00Z");
const em = (minutosAtras: number) => new Date(agora - minutosAtras * MIN);
const registrado = (minutosAtras: number) => ({ tipo: "CANCELAMENTO", cStat: 135, em: em(minutosAtras) });
const consulta = (minutosAtras: number) => ({ tipo: "CONSULTA", cStat: 100, em: em(minutosAtras) });

describe("reconciliação do cancelamento", () => {
  test("a espera dobra a cada consulta e para em 6 horas", () => {
    expect([1, 2, 3, 4].map(esperaDaReconciliacao)).toEqual([MIN, 2 * MIN, 4 * MIN, 8 * MIN]);
    expect(esperaDaReconciliacao(30)).toBe(6 * 60 * MIN);
  });

  test("sem consulta depois do registro, consulta já", () => {
    expect(naVezDaReconciliacao([registrado(5)], agora)).toBe("AGORA");
    // Consulta anterior ao registro não conta.
    expect(naVezDaReconciliacao([consulta(9), registrado(5)], agora)).toBe("AGORA");
  });

  test("espera o tempo da última consulta antes de consultar de novo", () => {
    const tres = [registrado(30), consulta(20), consulta(10), consulta(3)];
    expect(naVezDaReconciliacao(tres, agora)).toBe("ESPERAR"); // 3 consultas: espera 4 min, passaram 3
    expect(naVezDaReconciliacao(tres, agora + MIN)).toBe("AGORA");
  });

  test("depois do limite de tentativas, desiste", () => {
    const muitas = [registrado(9000), ...Array.from({ length: TENTATIVAS_DA_RECONCILIACAO }, (_, i) => consulta(8000 - i))];
    expect(naVezDaReconciliacao(muitas, agora)).toBe("DESISTIU");
  });

  test("desfaz as entidades do XML", () => {
    expect(desescapar("Troca d&#39;agua &amp; prato &lt;errado&gt; &quot;x&quot; &apos;y&apos;")).toBe("Troca d'agua & prato <errado> \"x\" 'y'");
    expect(desescapar("&amp;amp;")).toBe("&amp;");
  });
});
