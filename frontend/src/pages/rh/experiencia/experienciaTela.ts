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

export function prazoEmTexto(l: LinhaExperiencia): string {
  if (l.situacao === "DESLIGADO" && l.desligamento) return `saiu em ${diaBr(l.desligamento)}`;
  if (l.diasRestantes < 0) return `terminou em ${diaBr(l.fim)}`;
  if (l.diasRestantes === 0) return "termina hoje";
  return `${l.diasRestantes} ${l.diasRestantes === 1 ? "dia" : "dias"} · termina em ${diaBr(l.fim)}`;
}

export function agrupar(linhas: LinhaExperiencia[]) {
  return {
    decidir: linhas.filter((l) => ["DECIDIR", "VENCIDO", "ENCERRAR"].includes(l.situacao)),
    andamento: linhas.filter((l) => l.situacao === "EM_ANDAMENTO"),
    resolvidos: linhas.filter((l) => !["DECIDIR", "VENCIDO", "ENCERRAR", "EM_ANDAMENTO"].includes(l.situacao)),
  };
}

/** Quanto da barra (o contrato inteiro) já passou e onde acaba o primeiro período, em %. */
export function marcasDaBarra(l: LinhaExperiencia) {
  const total = l.dias1 + l.dias2;
  const atePrazoAtual = l.etapa === 2 ? total : l.dias1;
  const limitar = (n: number) => Math.max(0, Math.min(100, n));
  return { andado: limitar(((atePrazoAtual - l.diasRestantes) / total) * 100), divisa: l.dias2 > 0 ? limitar((l.dias1 / total) * 100) : null };
}
