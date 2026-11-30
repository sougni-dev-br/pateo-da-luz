// Cobrança errada (cobrou a menos, esqueceu item): o prejuízo volta para a casa descontado
// da gorjeta, nunca do salário. Cada período desconta no máximo o teto (% da gorjeta da
// pessoa); o resto passa ao próximo. Na saída (rescisão), desconta o que couber na gorjeta
// da rescisão e o restante fica registrado como perdoado.
import { round2 } from "./vt-calc.js";

export const TETO_COBRANCA_PADRAO = 30;

export type CobrancaAberta = {
  id: string;
  employeeId: string;
  ocorrenciaEm: Date;
  referencia: string | null;
  descricao: string;
  valorTotal: number;
  // Parcelas já gravadas em períodos fechados (vales não cancelados).
  jaDescontado: number;
  perdoado: number;
};

// A gorjeta da pessoa no período, antes das parcelas de cobrança.
export type BaseDaPessoa = {
  employeeId: string;
  gorjeta: number;
  // Outros vales do período (descontos e créditos): a parcela não deixa a gorjeta líquida negativa.
  descontos: number;
  creditos: number;
  // Saiu no período: desconta o que couber, sem teto, e perdoa o resto.
  saida: boolean;
  // Sem gorjeta a descontar agora: só salário, ou a gorjeta já foi paga no termo de rescisão.
  semGorjeta: boolean;
};

export type ParcelaCobranca = {
  cobrancaId: string;
  employeeId: string;
  valor: number;
  saldoAntes: number;
  saldoDepois: number;
  // Restante perdoado na saída (só quando saida = true).
  perdoar: number;
  descricao: string;
  referencia: string | null;
};

export const saldoDaCobranca = (c: Pick<CobrancaAberta, "valorTotal" | "jaDescontado" | "perdoado">) =>
  Math.max(0, round2(c.valorTotal - c.jaDescontado - c.perdoado));

export function rotuloDaParcela(c: { descricao: string; referencia: string | null }): string {
  return `Cobrança errada${c.referencia ? ` (${c.referencia})` : ""}: ${c.descricao}`.slice(0, 300);
}

// Parcelas do período, da cobrança mais antiga para a mais nova, dividindo o teto da pessoa.
export function parcelasDoPeriodo(cobrancas: CobrancaAberta[], pessoas: BaseDaPessoa[], tetoPct: number): ParcelaCobranca[] {
  const teto = Math.min(100, Math.max(0, tetoPct)) / 100;
  const porPessoa = new Map(pessoas.map((p) => [p.employeeId, p]));
  const ordenadas = [...cobrancas].sort((a, b) => a.ocorrenciaEm.getTime() - b.ocorrenciaEm.getTime() || a.id.localeCompare(b.id));
  const restante = new Map<string, number>();
  const parcelas: ParcelaCobranca[] = [];
  for (const c of ordenadas) {
    const p = porPessoa.get(c.employeeId);
    if (!p || p.semGorjeta) continue;
    if (!restante.has(p.employeeId)) {
      const disponivel = Math.max(0, round2(p.gorjeta - p.descontos + p.creditos));
      restante.set(p.employeeId, p.saida ? disponivel : Math.min(disponivel, round2(p.gorjeta * teto)));
    }
    const saldoAntes = saldoDaCobranca(c);
    if (saldoAntes <= 0) continue;
    const valor = Math.min(saldoAntes, restante.get(p.employeeId)!);
    restante.set(p.employeeId, round2(restante.get(p.employeeId)! - valor));
    const saldoDepois = round2(saldoAntes - valor);
    const perdoar = p.saida ? saldoDepois : 0;
    if (valor <= 0 && perdoar <= 0) continue;
    parcelas.push({
      cobrancaId: c.id, employeeId: c.employeeId, valor, saldoAntes, saldoDepois: p.saida ? 0 : saldoDepois, perdoar,
      descricao: c.descricao, referencia: c.referencia,
    });
  }
  return parcelas;
}
