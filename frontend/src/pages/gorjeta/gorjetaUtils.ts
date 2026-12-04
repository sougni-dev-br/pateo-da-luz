import type { CSSProperties } from "react";
import type { TipComputation, TipComputedParticipant, TipParticipantInput, TipParticipantKind, TipRegrasPessoa, TipValeType } from "../../api/client";

export const MONTHS = ["Janeiro", "Fevereiro", "Março", "Abril", "Maio", "Junho", "Julho", "Agosto", "Setembro", "Outubro", "Novembro", "Dezembro"];

export const VALE_LABELS: Record<TipValeType, string> = {
  REFEICAO: "Refeição", VALE_CONSUMO: "Vale consumo", RETIRADA_CAIXA: "Retirada de caixa",
  ADIANTAMENTO: "Adiantamento", OUTRO: "Outro desconto", CREDITO: "Crédito (soma)", COBRANCA_ERRADA: "Cobrança errada",
};

export const inputStyle: CSSProperties = {
  width: "100%", padding: "6px 8px", border: "1px solid var(--border)", borderRadius: 8,
  background: "var(--surface, #fff)", color: "inherit", font: "inherit",
};
export const numInputStyle: CSSProperties = { ...inputStyle, width: 64, textAlign: "right", padding: "4px 6px" };
export const panelStyle: CSSProperties = {
  border: "1px solid var(--border)", borderRadius: 12, padding: 16, display: "flex", flexDirection: "column", gap: 12,
};
export const mutedStyle: CSSProperties = { color: "var(--muted)", fontSize: 12 };

export function money(v: number | string | null | undefined) {
  if (v == null || v === "") return "—";
  const n = Number(v);
  return isNaN(n) ? "—" : n.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
}

export function pts(v: number | null | undefined) {
  if (v == null) return "—";
  return v.toLocaleString("pt-BR", { maximumFractionDigits: 2 });
}

export function fmtDate(iso: string | null) {
  if (!iso) return "—";
  const d = new Date(iso);
  return isNaN(d.getTime()) ? "—" : d.toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit", timeZone: "UTC" });
}

// "7:34", "7h34", "7,5" (horas decimais) → minutos. Vazio ou inválido → null.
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

// Divisor do salário-hora que a apuração manda (220; 210 desde 01/12/2026 no Pateo; 200 desde 16/12/2027).
// Ausente (backend antigo) = 220, o de antes da EC 141/2026.
export const divisorOuPadrao = (divisor: number | null | undefined): number => (divisor && divisor > 0 ? divisor : 220);

// Estimativa interna (aba "Controle HE" da planilha): hora normal = salário ÷ divisor do período;
// HE com 50%; adicional noturno de 20% sobre a hora noturna reduzida de 52,5 min.
export function estimarAdicionais(salario: number | null, heMin: number | null, noturnoMin: number | null, divisor: number | null | undefined) {
  if (!salario) return null;
  const hora = salario / divisorOuPadrao(divisor);
  const he = heMin ? (heMin / 60) * hora * 1.5 : 0;
  const noturno = noturnoMin ? (noturnoMin / 60) * ((hora * 0.2 * 60) / 52.5) : 0;
  return { he, noturno, total: he + noturno };
}

// Linha editável do rateio. Campos de ocorrência vazios = usar a Escala.
export type LocalRow = {
  employeeId: string;
  kind: TipParticipantKind;
  fixedAmount: string;
  pointsAdjustment: string;
  faltas: string;
  atestados: string;
  ferias: string;
  outrosDias: string;
  diasPrevistosOverride: string;
  regras: TipRegrasPessoa;
  diasSalarioOverride: string;
  rescisaoServicoBruto: string;
  rescisaoValorFixo: string;
  horaExtra: string;
  adicionalNoturno: string;
  justificada: boolean;
};

const s = (v: number | null | undefined) => (v == null ? "" : String(v));

export function toLocalRow(p: TipComputedParticipant): LocalRow {
  return {
    employeeId: p.employeeId,
    kind: p.kind,
    fixedAmount: s(p.fixedAmount),
    pointsAdjustment: p.pointsAdjustment ? String(p.pointsAdjustment) : "",
    faltas: p.faltasOrigem === "MANUAL" ? s(p.faltas) : "",
    atestados: p.atestadosOrigem === "MANUAL" ? s(p.atestados) : "",
    ferias: p.feriasOrigem === "MANUAL" ? s(p.ferias) : "",
    outrosDias: p.outrosDias ? String(p.outrosDias) : "",
    diasPrevistosOverride: s(p.diasPrevistosOverride),
    regras: { ...p.regras },
    diasSalarioOverride: s(p.diasSalarioOverride),
    rescisaoServicoBruto: p.rescisaoServicoOrigem === "MANUAL" ? s(p.rescisaoServicoBruto) : "",
    rescisaoValorFixo: s(p.rescisaoValorFixo),
    horaExtra: p.horaExtra ?? "",
    adicionalNoturno: p.adicionalNoturno ?? "",
    justificada: p.justificada,
  };
}

// Sem a permissão de ver Funcionários o backend manda o adiantamento como null (com
// permissão vem sempre número, 0 para quem não recebe). Oculto ≠ zero: o A pagar já o descontou.
export function adiantamentoOculto(lista: Pick<TipComputedParticipant, "adiantamentoSalarial">[]): boolean {
  return lista.some((p) => p.adiantamentoSalarial == null);
}
export const NOTA_ADIANTAMENTO_OCULTO = "A pagar já considera o adiantamento.";

// 1ª quinzena (sem registro que recebe por quinzena, paga no dia 15). Mesma regra do
// adiantamento: null = sem permissão (é metade do salário), "oculto", nunca zero. Ausente
// (backend antigo) = ninguém recebe por quinzena. A coluna só aparece quando alguém recebe
// ou quando o valor está oculto (aí não dá para saber quem recebe).
export function quinzenaOculta(lista: Pick<TipComputedParticipant, "primeiraQuinzena">[]): boolean {
  return lista.some((p) => p.primeiraQuinzena === null);
}
export function mostraQuinzena(lista: Pick<TipComputedParticipant, "primeiraQuinzena">[]): boolean {
  return quinzenaOculta(lista) || lista.some((p) => (p.primeiraQuinzena ?? 0) > 0);
}
export const NOTA_QUINZENA_OCULTA = "A pagar já considera a 1ª quinzena.";
export const REGRA_QUINZENA = "1ª quinzena = metade do salário base, paga no dia 15 a quem recebe por quinzena (cadastro). Já paga: sai do total (acerto do dia 30).";

// Hora extra + adicional noturno de quem não tem registro (vem do backend, já no A pagar).
// null = sem permissão de ver Funcionários (deriva do salário): "oculto", nunca zero.
export function valorHoraExtraTotal(p: Pick<TipComputedParticipant, "valorHoraExtra" | "valorAdicionalNoturno">): number | null {
  if (p.valorHoraExtra == null) return null;
  return Math.round((p.valorHoraExtra + (p.valorAdicionalNoturno ?? 0)) * 100) / 100;
}
const semTexto = (t: string | null | undefined) => t == null || t.trim() === "";
/** Hora extra que vale: a digitada e, se nada foi digitado, a que o Ponto fechado trouxe. */
export const horaExtraDe = (p: Pick<TipComputedParticipant, "horaExtra" | "horaExtraPonto">): string | null => (semTexto(p.horaExtra) ? p.horaExtraPonto ?? null : p.horaExtra);
export const noturnoDe = (p: Pick<TipComputedParticipant, "adicionalNoturno" | "adicionalNoturnoPonto">): string | null => (semTexto(p.adicionalNoturno) ? p.adicionalNoturnoPonto ?? null : p.adicionalNoturno);
/** Horas da linha da tela: o digitado e, vazio, as do Ponto. */
export const horasDaLinha = (digitado: string, doPonto?: string | null): string | null => (digitado.trim() === "" ? doPonto ?? null : digitado);
export const dicaDoPonto = (doPonto: string | null | undefined, digitado: string): string | undefined =>
  doPonto && digitado.trim() === "" ? `Do Ponto fechado (${doPonto}). Digite para trocar.` : undefined;
export const regraHoraExtra = (divisor: number | null | undefined): string =>
  `Hora extra = salário ÷ ${divisorOuPadrao(divisor)} × 1,5; adicional noturno = 20% sobre a hora noturna de 52,5 min.`;
export const NOTA_HORA_EXTRA_OCULTA = "A pagar já considera a hora extra.";

// DSR sobre a hora extra e o noturno (sem registro, a partir de setembro/2026), já no A pagar.
// A coluna só aparece quando alguém tem DSR, ou quando o valor está oculto para quem tem horas.
// Ausente (backend antigo) = ninguém tem.
export const REGRA_DSR = "DSR = (hora extra + noturno) × domingos e feriados ÷ dias úteis do mês.";
export const NOTA_DSR_OCULTO = "A pagar já considera o DSR.";
export function mostraDsr(
  lista: Pick<TipComputedParticipant, "valorDsr" | "horaExtra" | "adicionalNoturno" | "horaExtraPonto" | "adicionalNoturnoPonto">[],
): boolean {
  const temHoras = (p: Pick<TipComputedParticipant, "horaExtra" | "adicionalNoturno" | "horaExtraPonto" | "adicionalNoturnoPonto">) =>
    (parseHoras(horaExtraDe(p)) ?? 0) > 0 || (parseHoras(noturnoDe(p)) ?? 0) > 0;
  return lista.some((p) => (p.valorDsr ?? 0) > 0 || (p.valorDsr === null && temHoras(p)));
}

// Ordem da planilha: quem está no mês primeiro, por nome; desligados no fim.
export function ordenar(list: TipComputedParticipant[]): TipComputedParticipant[] {
  const peso = (p: TipComputedParticipant) => (p.tipoCalculo === "MES" ? 0 : p.tipoCalculo === "FORA_DO_PERIODO" ? 2 : 1);
  return [...list].sort((a, b) => peso(a) - peso(b) || a.employeeName.localeCompare(b.employeeName, "pt-BR"));
}

export function toRows(comp: TipComputation): LocalRow[] {
  return ordenar(comp.participants).map(toLocalRow);
}

const numOrNull = (v: string) => (v.trim() === "" ? null : Number(v.replace(",", ".")));

export function toPayload(r: LocalRow): TipParticipantInput {
  return {
    employeeId: r.employeeId,
    kind: r.kind,
    fixedAmount: r.kind === "FIXO" ? (numOrNull(r.fixedAmount) ?? 0) : null,
    pointsAdjustment: numOrNull(r.pointsAdjustment) ?? 0,
    faltas: numOrNull(r.faltas),
    atestados: numOrNull(r.atestados),
    ferias: numOrNull(r.ferias),
    outrosDias: numOrNull(r.outrosDias),
    diasPrevistosOverride: numOrNull(r.diasPrevistosOverride),
    ...r.regras,
    diasSalarioOverride: numOrNull(r.diasSalarioOverride),
    rescisaoServicoBruto: numOrNull(r.rescisaoServicoBruto),
    rescisaoValorFixo: numOrNull(r.rescisaoValorFixo),
    horaExtra: r.horaExtra || null,
    adicionalNoturno: r.adicionalNoturno || null,
    justificada: r.justificada,
  };
}

export type RowPatch = (employeeId: string, patch: Partial<LocalRow>) => void;

// CSV com ponto e vírgula e vírgula decimal: abre direto no Excel em português.
export function baixarCsv(nome: string, linhas: Array<Array<string | number | null>>) {
  const celula = (v: string | number | null) => {
    if (v == null) return "";
    const t = typeof v === "number" ? String(v).replace(".", ",") : v;
    return /[;"\n]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t;
  };
  const csv = "﻿" + linhas.map((l) => l.map(celula).join(";")).join("\r\n");
  const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = nome;
  a.click();
  URL.revokeObjectURL(url);
}

// Datas no fuso de quem usa (toISOString é UTC: depois das 21h em Brasília já é "amanhã").
const doisDigitos = (n: number) => String(n).padStart(2, "0");
export function hojeLocal(): string {
  const d = new Date();
  return `${d.getFullYear()}-${doisDigitos(d.getMonth() + 1)}-${doisDigitos(d.getDate())}`;
}
export function mesLocal(mesesAtras = 0): string {
  const d = new Date();
  d.setDate(1);
  d.setMonth(d.getMonth() - mesesAtras);
  return `${d.getFullYear()}-${doisDigitos(d.getMonth() + 1)}`;
}
