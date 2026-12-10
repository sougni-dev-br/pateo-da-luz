import type { ConciliacaoSalao } from "../../api/client";

export type AvisoDaConciliacao = {
  tom: "ok" | "warning" | "error";
  titulo: string;
  dias: Array<{ data: string; mensagens: string[] }>;
};

const plural = (n: number, um: string, varios: string) => (n === 1 ? `1 ${um}` : `${n} ${varios}`);

/** Resume a conciliação do Salão para a tela: um aviso só, com os dias que precisam de olhar. */
export function avisoDaConciliacao(conciliacao: ConciliacaoSalao | null): AvisoDaConciliacao | null {
  if (!conciliacao) return null;
  const { resumo } = conciliacao;
  const comProblema = conciliacao.dias
    .filter((d) => d.status === "ERRO" || d.status === "ALERTA")
    .map((d) => ({ data: d.data, mensagens: d.achados.map((a) => a.mensagem) }));

  if (resumo.ERRO > 0) {
    return { tom: "error", titulo: `${plural(resumo.ERRO, "dia não bate", "dias não batem")} com as vendas do Agile.`, dias: comProblema };
  }
  if (resumo.ALERTA > 0) {
    return { tom: "warning", titulo: `${plural(resumo.ALERTA, "dia", "dias")} com ponto de atenção na conferência com o Agile.`, dias: comProblema };
  }
  if (resumo.OK === 0) return null;
  return { tom: "ok", titulo: `${plural(resumo.OK, "dia conferido", "dias conferidos")} com as vendas do Agile: ${resumo.OK === 1 ? "bate" : "todos batem"}.`, dias: [] };
}
