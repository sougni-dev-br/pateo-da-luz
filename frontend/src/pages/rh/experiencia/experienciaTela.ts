import type { LinhaExperiencia, SituacaoExperiencia } from "../../../api/experiencia";
import type { StatusTone } from "../../../design-system/components/StatusBadge";

export const diaBr = (iso: string) => iso.split("-").reverse().join("/");

export const CRITERIOS = [
  { chave: "pontualidade", rotulo: "Pontualidade" },
  { chave: "qualidade", rotulo: "Qualidade do trabalho" },
  { chave: "equipe", rotulo: "Trabalho em equipe" },
  { chave: "postura", rotulo: "Postura e apresentação" },
] as const;

export const ROTULO_DECISAO = { PRORROGAR: "Prorrogar", EFETIVAR: "Efetivar", ENCERRAR: "Não continuar" } as const;

const SITUACAO: Record<SituacaoExperiencia, { tom: StatusTone; texto: string }> = {
  EM_ANDAMENTO: { tom: "info", texto: "Em andamento" },
  DECIDIR: { tom: "warning", texto: "Decidir" },
  VENCIDO: { tom: "danger", texto: "Prazo venceu sem decisão" },
  EFETIVADO: { tom: "success", texto: "Fica na equipe" },
  ENCERRAR: { tom: "neutral", texto: "Não continuar" },
  DESLIGADO: { tom: "neutral", texto: "Desligado" },
  DISPENSADO: { tom: "neutral", texto: "Sem experiência" },
};

export function situacaoDe(l: LinhaExperiencia): { tom: StatusTone; texto: string } {
  if (l.situacao === "ENCERRAR") return { tom: "warning", texto: "Falta a rescisão" };
  if (l.situacao === "VENCIDO" && l.decisao === "ENCERRAR") return { tom: "danger", texto: "Venceu sem rescisão" };
  if (l.situacao === "VENCIDO" && l.etapa === 1 && l.fim2) return { tom: "danger", texto: "Confirmar prorrogação" };
  if (l.situacao === "EM_ANDAMENTO" && l.decisao === "PRORROGAR") return { tom: "info", texto: "Vai prorrogar" };
  return SITUACAO[l.situacao];
}

export type ComPrazo = LinhaExperiencia & { proximo: NonNullable<LinhaExperiencia["proximo"]> };

/** O que precisa ser feito até a data. */
export function oQueFazer(l: ComPrazo): string {
  if (l.decisao === "ENCERRAR") return "Lançar a rescisão";
  if (l.decisao === "PRORROGAR") return "Assinar a prorrogação";
  return l.proximo.etapa === 2 || !l.fim2 ? "Efetivar ou encerrar" : "Prorrogar ou encerrar";
}

export function quantoFalta(faltam: number): string {
  if (faltam < 0) return "último dia útil já passou";
  if (faltam === 0) return "é hoje";
  return faltam === 1 ? "é amanhã" : `faltam ${faltam} dias`;
}

export const urgencia = (faltam: number) => (faltam <= 7 ? "urgente" : faltam <= 30 ? "perto" : "longe");

export function diaDaSemana(iso: string) {
  return new Date(`${iso}T12:00:00.000Z`).toLocaleDateString("pt-BR", { weekday: "long", timeZone: "UTC" });
}

export function terminouEm(l: LinhaExperiencia): string {
  if (l.situacao === "DESLIGADO" && l.desligamento) return `saiu em ${diaBr(l.desligamento)}`;
  return l.diasRestantes < 0 ? `terminou em ${diaBr(l.fim)}` : `termina em ${diaBr(l.fim)}`;
}

/** Os prazos por cumprir, juntos por data e do mais próximo ao mais distante; o resto fica para consulta. */
export function separar(linhas: LinhaExperiencia[]) {
  const comPrazo = linhas.filter((l): l is ComPrazo => l.proximo !== null)
    .sort((a, b) => a.proximo.decidirAte.localeCompare(b.proximo.decidirAte));
  const datas = [...new Set(comPrazo.map((l) => l.proximo.decidirAte))];
  return {
    prazos: datas.map((data) => ({ data, linhas: comPrazo.filter((l) => l.proximo.decidirAte === data) })),
    consulta: linhas.filter((l) => l.proximo === null),
  };
}
