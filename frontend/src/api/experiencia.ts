import { request } from "./client";

export type SituacaoExperiencia = "EM_ANDAMENTO" | "DECIDIR" | "VENCIDO" | "EFETIVADO" | "ENCERRAR" | "DESLIGADO" | "DISPENSADO" | "INDETERMINADO";
export type DecisaoExperiencia = "PRORROGAR" | "EFETIVAR" | "ENCERRAR";

export type AvaliacaoExperiencia = {
  etapa: 1 | 2;
  pontualidade: number | null;
  qualidade: number | null;
  equipe: number | null;
  postura: number | null;
  comentario: string | null;
  decisao: DecisaoExperiencia | null;
  autor: string | null;
  em: string;
};

export type LinhaExperiencia = {
  employeeId: string;
  nome: string;
  apelido: string | null;
  cargo: string | null;
  setor: string | null;
  inicio: string;
  dias1: number;
  dias2: number;
  dispensado: boolean;
  observacao: string | null;
  ajustado: boolean;
  situacao: SituacaoExperiencia;
  etapa: 1 | 2;
  decisao: DecisaoExperiencia | null;
  fim: string;
  fim1: string;
  fim2: string | null;
  decidirAte: string;
  diasRestantes: number;
  saidaAnterior: string | null; diasAntesDoRegistro: number;
  indenizacaoSeDesligarHoje: number | null;
  /** O próximo prazo que ainda dá para cumprir; `null` quando só resta consultar. */
  proximo: { data: string; etapa: 1 | 2; decidirAte: string; faltam: number; ultimo: boolean; depois: string | null; assinarAte: string | null } | null;
  /** O que aconteceu com quem não tem mais prazo: saiu (com a rescisão lançada ou não) ou ficou. */
  desfecho: { texto: string; rescisao: "LANCADA" | "PENDENTE" | null } | null;
  /** Passou do primeiro período sem ninguém dizer nada e seguiu para o último prazo. */
  seguiuSemDecisao: boolean;
  desligamento: string | null;
  avaliacoes: AvaliacaoExperiencia[];
};

export type ListaExperiencia = {
  hoje: string;
  linhas: LinhaExperiencia[];
  fora: Array<{ employeeId: string; nome: string }>;
};

export type IndicadoresExperiencia = {
  de: string;
  ate: string;
  faltas: string[];
  /** `null` quando a pessoa não tem acesso ao módulo de Ocorrências. */
  atestados: string[] | null;
  atrasos: { dias: number; minutos: number } | null;
  ocorrencias: Array<{ data: string; tipo: string; descricao: string }> | null;
};

export type PrazosExperiencia = { inicio: string; dias1: number; dias2: number; dispensado: boolean; observacao: string | null };
export type DadosAvaliacao = Pick<AvaliacaoExperiencia, "pontualidade" | "qualidade" | "equipe" | "postura" | "comentario" | "decisao">;

const gravar = (corpo: unknown): RequestInit => ({ method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(corpo) });

export const getExperiencias = () => request<ListaExperiencia>("/payroll/experiencia");
export const getIndicadoresExperiencia = (id: string) => request<IndicadoresExperiencia>(`/payroll/experiencia/${id}/indicadores`);
export const salvarPrazosExperiencia = (id: string, prazos: PrazosExperiencia) => request<LinhaExperiencia>(`/payroll/experiencia/${id}`, gravar(prazos));
export const salvarAvaliacaoExperiencia = (id: string, etapa: 1 | 2, dados: DadosAvaliacao) =>
  request<LinhaExperiencia>(`/payroll/experiencia/${id}/avaliacao/${etapa}`, gravar(dados));
