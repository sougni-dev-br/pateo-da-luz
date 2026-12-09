// Prazo e texto da contingência offline da NFC-e (sem banco, sem rede).
// Prazo: até o fim do primeiro dia útil seguinte à emissão (Ajuste SINIEF 19/16, cl. 11ª, §1º, II; MOC, Contingência
// NFC-e, seções 1 e 3). Conta conservadora do plano §7.3: o sábado conta como dia útil; só domingos e feriados de
// São Paulo (nfce/feriados.ts) são pulados, até a SEFAZ dizer outra coisa.
import { deslocamentoEmMinutos } from "../nfce/datas.js";
import { feriadosDeSaoPaulo } from "../nfce/feriados.js";

const FUSO = "America/Sao_Paulo";
const DIA = new Intl.DateTimeFormat("en-CA", { timeZone: FUSO, year: "numeric", month: "2-digit", day: "2-digit" });
const DOMINGO = 0;

/** Justificativa da entrada em contingência (xJust: 15 a 256 caracteres). */
export const JUSTIFICATIVA_DA_CONTINGENCIA = "SEFAZ sem resposta na autorizacao e na consulta da NFC-e; emissao em contingencia offline";

/** Por quanto tempo, depois de entrar, as notas seguintes já saem em contingência sem tentar a SEFAZ (cada tentativa espera o timeout). */
export const JANELA_DA_CONTINGENCIA_MS = 10 * 60_000;

function diaDeSaoPaulo(data: Date): { ano: number; mes: number; dia: number } {
  const [ano, mes, dia] = DIA.format(data).split("-").map(Number);
  return { ano, mes, dia };
}

const diaUtil = (ano: number, mes: number, dia: number) => {
  const semana = new Date(Date.UTC(ano, mes - 1, dia)).getUTCDay();
  const chave = `${String(mes).padStart(2, "0")}-${String(dia).padStart(2, "0")}`;
  return semana !== DOMINGO && !feriadosDeSaoPaulo(ano).has(chave);
};

/** 23:59:59.999 do dia útil seguinte à emissão, no fuso de São Paulo. */
export function prazoDeTransmissao(emissao: Date): Date {
  const hoje = diaDeSaoPaulo(emissao);
  for (let n = 1; n <= 15; n++) {
    const d = new Date(Date.UTC(hoje.ano, hoje.mes - 1, hoje.dia + n));
    const [ano, mes, dia] = [d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate()];
    if (!diaUtil(ano, mes, dia)) continue;
    const fimSemFuso = Date.UTC(ano, mes - 1, dia, 23, 59, 59, 999);
    return new Date(fimSemFuso - deslocamentoEmMinutos(new Date(fimSemFuso)) * 60_000);
  }
  throw new Error("Sem dia útil em 15 dias: calendário de feriados inconsistente.");
}
