// Hora extra e adicional noturno de quem não tem registro, pagos na lista da gorjeta
// (regras do dono, out/2026). Funções puras.
//
//   hora normal         = salário base ÷ divisor (220; 210 desde 01/12/2026 no Pateo; 200 desde 16/12/2027)
//   hora extra          = horas × hora normal × 1,5 (sempre +50%)
//   adicional noturno   = horas × hora normal × 20% × 60 ÷ 52,5 (hora noturna reduzida)
//
// Ex.: base R$ 2.200 → hora R$ 10,00; 10h de HE = R$ 150,00; 7h de noturno = R$ 16,00.
//
// DSR (descanso semanal remunerado) sobre a HE e o noturno, a partir de setembro/2026:
//   até 30/11/2026: DSR = (hora extra + noturno) × descansos ÷ úteis, no MÊS CIVIL do salário
//   a partir de 01/12/2026 (dois repousos; 5×2 no Pateo desde 01/12, a EC 141/2026 exige desde 16/12):
//   DSR = 1/6 das extras (perguntas frequentes do MTE)
//   úteis     = segunda a sábado que não são feriado
//   descansos = domingos + feriados de segunda a sábado (feriado no domingo conta uma vez)
// Feriados de São Paulo capital (holidays.ts). Ex.: setembro/2026 tem 25 úteis e 5
// descansos; HE de R$ 127,34 → DSR R$ 25,47.

import { holidaysForYear } from "./holidays.js";
import { round2 } from "./vt-calc.js";

// Divisor do salário-hora pela jornada semanal máxima (EC 141/2026, art. 6º; Decreto 13.173/2026, art. 5º):
// 44h → 220; 42h → 210; 40h a partir de 16/12/2027 → 200. Vale o dia civil (UTC). A lei manda o 210 a partir de
// 16/12/2026; o Pateo começou a 5×2 em 01/12/2026 (decisão do Eli) e paga o 210 desde então — o divisor mais
// favorável prevalece (Decreto 13.173, art. 5º, parágrafo único).
const DIVISORES_POR_DATA: ReadonlyArray<{ desde: string; divisor: number }> = [
  { desde: "2027-12-16", divisor: 200 },
  { desde: "2026-12-01", divisor: 210 },
];
export const DIVISOR_ANTES_EC141 = 220;

export function divisorHoras(dia: Date): number {
  const iso = dia.toISOString().slice(0, 10);
  return DIVISORES_POR_DATA.find((d) => iso >= d.desde)?.divisor ?? DIVISOR_ANTES_EC141;
}

export const FATOR_HORA_EXTRA = 1.5;
export const PERCENTUAL_NOTURNO = 0.2;
export const MINUTOS_HORA_NOTURNA = 52.5;

// Mesmas regras da tela (gorjetaUtils.parseHoras): "7:34", "7h34", "7,5" (horas
// decimais) → minutos. Vazio ou ilegível → null.
export function parseHoras(texto: string | null | undefined): number | null {
  if (!texto) return null;
  const s = texto.trim().toLowerCase().replace("h", ":");
  const hm = /^(\d{1,3}):(\d{1,2})$/.exec(s);
  if (hm) return Number(hm[1]) * 60 + Number(hm[2]);
  const dec = Number(s.replace(",", "."));
  return isNaN(dec) ? null : Math.round(dec * 60);
}

export function fmtHoras(min: number | null): string {
  if (min == null) return "";
  return `${Math.floor(min / 60)}:${String(min % 60).padStart(2, "0")}`;
}

// Minutos que entram na conta: ilegível ou negativo não paga nada (vira aviso na apuração).
export const minutosValidos = (texto: string | null | undefined): number => Math.max(0, parseHoras(texto) ?? 0);

// Teto de horas por período: mais que isso é erro de digitação (ex.: "750" no lugar de "7:50").
export const MAXIMO_HORAS_PERIODO = 300;

// O que a tela manda vira h:mm gravado. Vazio = null; negativo ou acima do teto = erro.
// Ilegível fica como veio (pode ser texto antigo da contabilidade): conta zero e vira
// aviso na apuração — recusar travaria a gravação da lista inteira.
export function normalizarHorasDigitadas(valor: unknown, rotulo: string): { texto: string | null } | { erro: string } {
  if (valor == null || String(valor).trim() === "") return { texto: null };
  const texto = String(valor).trim().slice(0, 20);
  const min = parseHoras(texto);
  if (min == null) return { texto };
  if (min < 0) return { erro: `${rotulo}: ${texto} não pode ser negativo.` };
  if (min > MAXIMO_HORAS_PERIODO * 60) return { erro: `${rotulo}: ${fmtHoras(min)} passa de ${MAXIMO_HORAS_PERIODO} horas no período.` };
  return { texto: fmtHoras(min) };
}

export function valoresAdicionais(salarioBase: number | null, horaExtraMin: number, noturnoMin: number, divisor: number) {
  if (!salarioBase || salarioBase <= 0 || divisor <= 0) return { valorHoraExtra: 0, valorAdicionalNoturno: 0 };
  const hora = salarioBase / divisor;
  return {
    valorHoraExtra: round2((Math.max(0, horaExtraMin) / 60) * hora * FATOR_HORA_EXTRA),
    valorAdicionalNoturno: round2((Math.max(0, noturnoMin) / 60) * hora * PERCENTUAL_NOTURNO * (60 / MINUTOS_HORA_NOTURNA)),
  };
}

// Primeiro mês com DSR (decisão do dono): os meses antes dele não pagavam, e um período
// ainda aberto de antes não pode ganhar um valor que nunca existiu.
export const DSR_DESDE = { ano: 2026, mes: 9 };

const pad2 = (n: number) => String(n).padStart(2, "0");

export function diasDoMesDsr(ano: number, mes: number): { uteis: number; descansos: number } {
  const feriados = holidaysForYear(ano);
  const ultimo = new Date(Date.UTC(ano, mes, 0)).getUTCDate();
  let uteis = 0;
  let descansos = 0;
  for (let dia = 1; dia <= ultimo; dia += 1) {
    const domingo = new Date(Date.UTC(ano, mes - 1, dia)).getUTCDay() === 0;
    if (domingo || feriados.has(`${pad2(mes)}-${pad2(dia)}`)) descansos += 1;
    else uteis += 1;
  }
  return { uteis, descansos };
}

// ─── Mês dividido nas viradas da EC 141/2026 ────────────────────────────────────
// O divisor e a regra do DSR podem mudar no meio do mês (o divisor 200 em 16/12/2027): cada parte do mês civil do
// salário é uma faixa, e as horas de cada faixa são pagas pela regra dela.
export type RegraDsr = "LEI_605" | "UM_SEXTO";
export type FaixaDoMes = { inicio: string; fim: string; divisor: number; dsr: RegraDsr };
// 01/12/2026: 5×2 no Pateo — divisor 210 e DSR de 1/6 (decisão do Eli; cai no 1º dia do mês, não corta).
// 16/12/2027: divisor 200.
const VIRADAS = ["2026-12-01", "2027-12-16"];
const DSR_UM_SEXTO_DESDE = "2026-12-01";

const isoDia = (ano: number, mes: number, dia: number) => `${ano}-${pad2(mes)}-${pad2(dia)}`;
const diaAnterior = (iso: string) => new Date(Date.parse(`${iso}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10);

export function faixasDoMes(ano: number, mes: number): FaixaDoMes[] {
  const ultimo = new Date(Date.UTC(ano, mes, 0)).getUTCDate();
  const inicioMes = isoDia(ano, mes, 1);
  const fimMes = isoDia(ano, mes, ultimo);
  const cortes = VIRADAS.filter((v) => v > inicioMes && v <= fimMes);
  const inicios = [inicioMes, ...cortes];
  return inicios.map((inicio, i) => {
    const fim = i + 1 < inicios.length ? diaAnterior(inicios[i + 1]) : fimMes;
    const data = new Date(`${inicio}T00:00:00Z`);
    return { inicio, fim, divisor: divisorHoras(data), dsr: inicio >= DSR_UM_SEXTO_DESDE ? "UM_SEXTO" : "LEI_605" };
  });
}

// Úteis (seg–sáb) e descansos (domingos + feriados) entre duas datas do mesmo mês.
function diasDaFaixaDsr(f: FaixaDoMes): { uteis: number; descansos: number } {
  const [ano, mes] = f.inicio.split("-").map(Number);
  const feriados = holidaysForYear(ano);
  let uteis = 0;
  let descansos = 0;
  for (let dia = Number(f.inicio.slice(8)); dia <= Number(f.fim.slice(8)); dia += 1) {
    const domingo = new Date(Date.UTC(ano, mes - 1, dia)).getUTCDay() === 0;
    if (domingo || feriados.has(`${pad2(mes)}-${pad2(dia)}`)) descansos += 1;
    else uteis += 1;
  }
  return { uteis, descansos };
}

const diasDaFaixa = (f: FaixaDoMes) => Number(f.fim.slice(8)) - Number(f.inicio.slice(8)) + 1;

// Reparte um total entre as faixas: pelo que o Ponto apurou em cada uma (o pago já descontou o banco de
// horas, então segue a proporção do feito); sem o Ponto, pelos dias de cada faixa.
function repartir(total: number, faixas: FaixaDoMes[], pesos: number[] | null): number[] {
  const somaPesos = pesos ? pesos.reduce((a, b) => a + b, 0) : 0;
  const base = somaPesos > 0 ? (pesos as number[]) : faixas.map(diasDaFaixa);
  const soma = base.reduce((a, b) => a + b, 0);
  return base.map((p) => (soma > 0 ? (total * p) / soma : 0));
}

export type PesoDaFaixa = { extraMin: number; noturnoMin: number };

const NOTURNO_TEXTO = "adicional noturno = 20% sobre a hora noturna de 52,5 min.";
const DSR_LEI_605 = "(hora extra + noturno) × domingos e feriados ÷ dias úteis";
const diaBr = (iso: string) => iso.split("-").reverse().join("/");

/** A regra da hora extra e a do DSR do mês, em texto (o que a lista de pagamento e o PDF mostram). */
export function textosDoMes(ano: number, mes: number): { horaExtra: string; dsr: string } {
  const faixas = faixasDoMes(ano, mes);
  const divisores = new Set(faixas.map((f) => f.divisor));
  const horaExtra = divisores.size === 1
    ? `Hora extra = salário ÷ ${faixas[0].divisor} × 1,5; ${NOTURNO_TEXTO}`
    : `Hora extra = salário ÷ ${faixas.map((f, i) => `${f.divisor} ${i === 0 ? `até ${diaBr(f.fim)}` : `a partir de ${diaBr(f.inicio)}`}`).join(" e ÷ ")}, × 1,5; ${NOTURNO_TEXTO}`;
  const regras = new Set(faixas.map((f) => f.dsr));
  let dsr: string;
  if (regras.size === 1 && regras.has("LEI_605")) dsr = `DSR = ${DSR_LEI_605} do mês.`;
  else if (regras.size === 1) dsr = "DSR = 1/6 da hora extra + noturno (dois repousos por semana, EC 141/2026).";
  else {
    const virada = faixas.find((f) => f.dsr === "UM_SEXTO") as FaixaDoMes;
    // A 1ª parte conta só os domingos, feriados e dias úteis dela (de 01 até a véspera da virada).
    dsr = `DSR = ${DSR_LEI_605} de ${diaBr(faixas[0].inicio)} a ${diaBr(diaAnterior(virada.inicio))} e 1/6 a partir de ${diaBr(virada.inicio)} (dois repousos por semana, EC 141/2026).`;
  }
  return { horaExtra, dsr };
}

/** Minutos de extra e de noturno que o Ponto apurou em cada faixa do mês (os dias, AAAA-MM-DD). */
export function pesosPorFaixa(ano: number, mes: number, dias: Array<{ data: string; extraMin: number; noturnoMin: number }>): PesoDaFaixa[] {
  return faixasDoMes(ano, mes).map((f) => dias
    .filter((d) => d.data >= f.inicio && d.data <= f.fim)
    .reduce((acc, d) => ({ extraMin: acc.extraMin + Math.max(0, d.extraMin), noturnoMin: acc.noturnoMin + Math.max(0, d.noturnoMin) }), { extraMin: 0, noturnoMin: 0 }));
}

/**
 * Hora extra, adicional noturno e DSR do mês civil do salário, faixa por faixa. Mês sem virada dá
 * exatamente o cálculo de antes (valoresAdicionais + dsrDoMes).
 * `pesos`: minutos que o Ponto apurou em cada faixa (mesma ordem de faixasDoMes); ausente = pelos dias.
 */
export function adicionaisDoMes(e: {
  salario: number | null; ano: number; mes: number; horaExtraMin: number; noturnoMin: number; pesos?: PesoDaFaixa[] | null;
}): { valorHoraExtra: number; valorAdicionalNoturno: number; valorDsr: number } {
  const faixas = faixasDoMes(e.ano, e.mes);
  const temDsr = e.ano * 12 + e.mes >= DSR_DESDE.ano * 12 + DSR_DESDE.mes;
  if (faixas.length === 1) {
    // Mês com uma regra só: o DSR sai dos valores já arredondados (a conta que a tela mostra bate no centavo).
    const { valorHoraExtra, valorAdicionalNoturno } = valoresAdicionais(e.salario, e.horaExtraMin, e.noturnoMin, faixas[0].divisor);
    const valorDsr = faixas[0].dsr === "LEI_605"
      ? dsrDoMes(valorHoraExtra, valorAdicionalNoturno, e.ano, e.mes)
      : temDsr ? round2((valorHoraExtra + valorAdicionalNoturno) / 6) : 0;
    return { valorHoraExtra, valorAdicionalNoturno, valorDsr };
  }
  if (!e.salario || e.salario <= 0) return { valorHoraExtra: 0, valorAdicionalNoturno: 0, valorDsr: 0 };
  const pesosOk = e.pesos && e.pesos.length === faixas.length ? e.pesos : null;
  const he = repartir(Math.max(0, e.horaExtraMin), faixas, pesosOk ? pesosOk.map((p) => p.extraMin) : null);
  const not = repartir(Math.max(0, e.noturnoMin), faixas, pesosOk ? pesosOk.map((p) => p.noturnoMin) : null);
  let totalHe = 0;
  let totalNot = 0;
  let totalDsr = 0;
  faixas.forEach((f, i) => {
    const hora = (e.salario as number) / f.divisor;
    const vHe = (he[i] / 60) * hora * FATOR_HORA_EXTRA;
    const vNot = (not[i] / 60) * hora * PERCENTUAL_NOTURNO * (60 / MINUTOS_HORA_NOTURNA);
    totalHe += vHe;
    totalNot += vNot;
    if (!temDsr) return;
    if (f.dsr === "UM_SEXTO") totalDsr += (vHe + vNot) / 6;
    else {
      const dias = diasDaFaixaDsr(f);
      if (dias.uteis > 0) totalDsr += ((vHe + vNot) * dias.descansos) / dias.uteis;
    }
  });
  return { valorHoraExtra: round2(totalHe), valorAdicionalNoturno: round2(totalNot), valorDsr: round2(totalDsr) };
}

export function valorDsr(adicionais: number, dias: { uteis: number; descansos: number }): number {
  if (adicionais <= 0 || dias.uteis <= 0) return 0;
  return round2((adicionais * dias.descansos) / dias.uteis);
}

// DSR da hora extra e do noturno de um mês civil (zero antes de DSR_DESDE).
export function dsrDoMes(valorHoraExtra: number, valorAdicionalNoturno: number, ano: number, mes: number): number {
  if (ano * 12 + mes < DSR_DESDE.ano * 12 + DSR_DESDE.mes) return 0;
  return valorDsr(valorHoraExtra + valorAdicionalNoturno, diasDoMesDsr(ano, mes));
}
