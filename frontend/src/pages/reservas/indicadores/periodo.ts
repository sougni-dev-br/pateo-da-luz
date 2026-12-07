// Período dos indicadores: fica no endereço (?aba=indicadores&de=…&ate=…); sem datas, o mês corrente.
import { diaValido } from "../formato";
import { MESES } from "../clientes/filtros";

export type Periodo = { de: string; ate: string };

/** O mesmo limite do servidor (dois anos). */
const MAX_DIAS = 731;
const UM_DIA_EM_MS = 86_400_000;

// Em UTC, para o fuso do aparelho não trocar o dia. Mês fora de 0–11 e dia 0 rolam para o vizinho.
const dia = (ano: number, mes: number, d: number) => new Date(Date.UTC(ano, mes, d)).toISOString().slice(0, 10);
const meses = (ano: number, primeiro: number, ultimo: number): Periodo => ({ de: dia(ano, primeiro, 1), ate: dia(ano, ultimo + 1, 0) });
const anoEMes = (hoje: string) => [Number(hoje.slice(0, 4)), Number(hoje.slice(5, 7)) - 1] as const;

export function atalhosDePeriodo(hoje: string): Array<Periodo & { rotulo: string }> {
  const [ano, mes] = anoEMes(hoje);
  return [
    { rotulo: "Mês atual", ...meses(ano, mes, mes) },
    { rotulo: "Mês anterior", ...meses(ano, mes - 1, mes - 1) },
    { rotulo: "Este ano", ...meses(ano, 0, 11) },
    { rotulo: "Últimos 12 meses", ...meses(ano, mes - 11, mes) },
  ];
}

export function lerPeriodo(params: URLSearchParams, hoje: string): Periodo {
  const [ano, mes] = anoEMes(hoje);
  const padrao = meses(ano, mes, mes);
  const lido = (chave: keyof Periodo) => { const v = params.get(chave) ?? ""; return diaValido(v) ? v : padrao[chave]; };
  return { de: lido("de"), ate: lido("ate") };
}

export function problemaDoPeriodo({ de, ate }: Periodo) {
  const dias = (Date.parse(ate) - Date.parse(de)) / UM_DIA_EM_MS;
  if (dias < 0) return "O início do período vem antes do fim.";
  return dias < MAX_DIAS ? null : "O período máximo é de dois anos.";
}

export const nomeDoMes = (mes: string) => `${MESES[Number(mes.slice(5, 7)) - 1]} de ${mes.slice(0, 4)}`;
