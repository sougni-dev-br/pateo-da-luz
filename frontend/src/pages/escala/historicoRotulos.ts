import type { OrigemEscalaHistorica, SituacaoEscalaHistorica } from "../../api/client";

export const ROTULO_SITUACAO: Record<SituacaoEscalaHistorica, string> = {
  TRABALHOU: "Trabalhou",
  FOLGA: "Folga",
  FOLGA_FERIADO: "Folga de feriado",
  FOLGA_BANCO_HORAS: "Folga (banco de horas)",
  ATESTADO: "Atestado",
  FALTA: "Falta",
  FERIAS: "Férias",
  AFASTAMENTO: "Afastamento",
  ABONO: "Abono de horas",
  ANTES_ADMISSAO: "Antes da admissão",
  APOS_DESLIGAMENTO: "Após o desligamento",
  SEM_REGISTRO: "Sem registro",
};

export const ROTULO_ORIGEM: Record<OrigemEscalaHistorica, string> = {
  ESCALA: "Escala do ERP",
  FERIAS_FOLHA: "Férias na folha",
  FERIAS_PROGRAMACAO: "Férias programadas (RH)",
  PONTO_RELOGIO: "Ponto eletrônico",
  PONTO_PAPEL: "Cartão de papel",
  PRESUMIDO: "Presumido (sem marca em mês com escala)",
  SNAPSHOT: "Gravado no desligamento",
  NENHUMA: "—",
};

const TOM: Record<SituacaoEscalaHistorica, string> = {
  TRABALHOU: "#1f7a4d", FOLGA: "#2563a8", FOLGA_FERIADO: "#2563a8", FOLGA_BANCO_HORAS: "#2563a8",
  ATESTADO: "#a15c07", FALTA: "#b42318", FERIAS: "#6d3fb2", AFASTAMENTO: "#6b7280", ABONO: "#a15c07",
  ANTES_ADMISSAO: "#9ca3af", APOS_DESLIGAMENTO: "#9ca3af", SEM_REGISTRO: "#9ca3af",
};
export const tomDaSituacao = (s: SituacaoEscalaHistorica) => TOM[s];

/** Situações que o resumo mostra, na ordem em que interessam a quem confere. */
export const SITUACOES_DO_RESUMO: SituacaoEscalaHistorica[] = [
  "TRABALHOU", "FOLGA", "FOLGA_FERIADO", "FOLGA_BANCO_HORAS", "ATESTADO", "FALTA", "FERIAS", "AFASTAMENTO", "ABONO", "SEM_REGISTRO",
];

export const dataBr = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`;
export const DIA_SEMANA = ["dom", "seg", "ter", "qua", "qui", "sex", "sáb"];
