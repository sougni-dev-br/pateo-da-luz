// Comparativo de período em andamento: os mesmos dias, não o período anterior inteiro.
//
// É a mesma regra do dashboard (compareRevenue, no frontend): vai do primeiro dia do período até o
// último dia com faturamento lançado, nunca além de hoje. Só a receita é recortada, porque só ela
// nasce dia a dia. CMV (contagem), folha, impostos e despesas são lançamentos do período e não se
// rateiam por dia.

const ultimoDiaDoMes = (ano: number, mes0: number) => new Date(Date.UTC(ano, mes0 + 1, 0)).getUTCDate();

/** "YYYY-MM-DD" do instante (o processo roda em UTC). */
export const chaveDoDia = (d: Date) => d.toISOString().slice(0, 10);

export function periodoEmAndamento(from: Date, to: Date, hoje: string): boolean {
  return chaveDoDia(from) <= hoje && hoje <= chaveDoDia(to);
}

/**
 * Último instante do dia equivalente, `meses` antes de `corte`. Mês mais curto limita ao seu último
 * dia (31/03 → 28/02); mês mais longo NÃO estica (30/11 → 30/10), como no dashboard.
 */
export function mesmoDiaMesesAntes(corte: Date, meses: number): Date {
  const total = corte.getUTCFullYear() * 12 + corte.getUTCMonth() - meses;
  const ano = Math.floor(total / 12);
  const mes0 = total - ano * 12;
  const dia = Math.min(corte.getUTCDate(), ultimoDiaDoMes(ano, mes0));
  return new Date(Date.UTC(ano, mes0, dia, 23, 59, 59, 999));
}

/** "01–09/11", "01/07–09/09" ou, com o ano, "01–09/12/2025". */
export function rotuloDoRecorte(de: Date, ate: Date, comAno: boolean): string {
  const dois = (n: number) => String(n).padStart(2, "0");
  const dia = (d: Date) => dois(d.getUTCDate());
  const mes = (d: Date) => dois(d.getUTCMonth() + 1);
  const fim = `${dia(ate)}/${mes(ate)}${comAno ? `/${ate.getUTCFullYear()}` : ""}`;
  const mesmoMes = de.getUTCMonth() === ate.getUTCMonth() && de.getUTCFullYear() === ate.getUTCFullYear();
  return mesmoMes ? `${dia(de)}–${fim}` : `${dia(de)}/${mes(de)}–${fim}`;
}
