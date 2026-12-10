// Conciliação diária do Salão (A8 da sessão Agile × PDV nativo), parte do Agile.
//
// Só lê. Confere, dia a dia, se o faturamento do Salão no ERP (RevenueEntry) é exatamente o
// que o Agile vendeu (AgileSale, venda a venda) e se não há linha de origem estranha. Divergência
// nunca é corrigida aqui: corrige-se na origem e o sync refaz a linha.
//
// As regras que leem pedido, pagamento e turno do PDV nativo (total nativo, suspeita de venda
// nos dois sistemas, dinheiro esperado × contado) entram depois que a Fase 1 do PDV for mesclada.
// Até lá, uma linha PDV_NATIVO só gera alerta.

import { SOURCE_PLATFORM_PDV_NATIVO } from "../../monthly/revenue-channels.js";

const ORIGEM_AGILE = "AGILE_PDV";
const TOLERANCIA = 0.005; // meio centavo: só absorve a soma em ponto flutuante

export type StatusDoDia = "OK" | "ALERTA" | "ERRO" | "SEM_MOVIMENTO" | "NAO_VERIFICAVEL";

export type CodigoDoAchado =
  | "AGILE_DUPLICADO"
  | "OUTRA_ORIGEM"
  | "NATIVO_SEM_CONFERENCIA"
  | "AGILE_DIVERGENTE"
  | "SEM_LINHA_DO_AGILE";

export type Achado = {
  codigo: CodigoDoAchado;
  gravidade: "ERRO" | "ALERTA";
  mensagem: string;
  diferenca?: number;
};

export type LinhaDoSalao = { origem: string | null; bruto: number; tickets: number };

export type DadosDoDia = {
  data: string; // YYYY-MM-DD
  /** Dia já encerrado (antes de hoje em São Paulo). Hoje ainda espera o sync das 16h/22h. */
  passado: boolean;
  /** Linhas de Salão não canceladas do dia. */
  linhasSalao: LinhaDoSalao[];
  /** Vendas de mesa RECEBIDAS guardadas venda a venda; null quando o dia não tem nenhuma venda guardada. */
  agile: { vendasRecebidas: number; totalRecebido: number } | null;
  /** Período travado (CMV fechado ou mês travado): o sync pula o dia sem gravar. */
  travado: boolean;
};

export type ConciliacaoDoDia = { data: string; status: StatusDoDia; achados: Achado[] };

const reais = (v: number) => v.toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const centavos = (v: number) => Math.round(v * 100) / 100;

function achadosDeOrigem(linhas: LinhaDoSalao[]): Achado[] {
  const achados: Achado[] = [];
  const doAgile = linhas.filter((l) => l.origem === ORIGEM_AGILE);
  if (doAgile.length > 1) {
    achados.push({ codigo: "AGILE_DUPLICADO", gravidade: "ERRO", mensagem: `${doAgile.length} linhas do Agile no mesmo dia: o Salão está contado mais de uma vez.` });
  }
  const outras = linhas.filter((l) => l.origem !== ORIGEM_AGILE && l.origem !== SOURCE_PLATFORM_PDV_NATIVO);
  if (outras.length > 0) {
    const rotulos = outras.map((l) => l.origem ?? "sem origem").join(", ");
    achados.push({ codigo: "OUTRA_ORIGEM", gravidade: "ERRO", mensagem: `Linha de Salão de outra origem (${rotulos}): o Salão só vem do Agile e do PDV nativo.` });
  }
  if (linhas.some((l) => l.origem === SOURCE_PLATFORM_PDV_NATIVO)) {
    achados.push({ codigo: "NATIVO_SEM_CONFERENCIA", gravidade: "ALERTA", mensagem: "Há linha do PDV nativo; a conferência das vendas nativas ainda não existe." });
  }
  return achados;
}

function achadoDoAgile(dia: DadosDoDia): Achado | null {
  if (!dia.agile) return null;
  const doAgile = dia.linhasSalao.filter((l) => l.origem === ORIGEM_AGILE);
  const motivoTrava = dia.travado ? " O período está travado: o sync não pôde gravar este dia." : "";

  if (doAgile.length === 0) {
    if (!dia.passado || dia.agile.vendasRecebidas === 0) return null;
    return {
      codigo: "SEM_LINHA_DO_AGILE",
      gravidade: "ERRO",
      mensagem: `O Agile tem ${dia.agile.vendasRecebidas} venda(s) (R$ ${reais(dia.agile.totalRecebido)}) e o Salão não tem linha do Agile.${motivoTrava}`,
      diferenca: centavos(dia.agile.totalRecebido)
    };
  }

  const bruto = doAgile.reduce((s, l) => s + l.bruto, 0);
  const tickets = doAgile.reduce((s, l) => s + l.tickets, 0);
  const diferenca = centavos(dia.agile.totalRecebido - bruto);
  if (Math.abs(dia.agile.totalRecebido - bruto) < TOLERANCIA && tickets === dia.agile.vendasRecebidas) return null;
  return {
    codigo: "AGILE_DIVERGENTE",
    gravidade: "ERRO",
    mensagem: `Salão no ERP R$ ${reais(bruto)} (${tickets} venda(s)) × vendas do Agile R$ ${reais(dia.agile.totalRecebido)} (${dia.agile.vendasRecebidas}).${motivoTrava}`,
    diferenca
  };
}

export function conciliarDia(dia: DadosDoDia): ConciliacaoDoDia {
  const achados = [...achadosDeOrigem(dia.linhasSalao)];
  const doAgile = achadoDoAgile(dia);
  if (doAgile) achados.unshift(doAgile);

  let status: StatusDoDia;
  if (achados.some((a) => a.gravidade === "ERRO")) status = "ERRO";
  else if (achados.length > 0) status = "ALERTA";
  else if (dia.agile === null && dia.linhasSalao.length > 0) status = "NAO_VERIFICAVEL";
  else if (dia.linhasSalao.length === 0 && (dia.agile?.vendasRecebidas ?? 0) === 0) status = "SEM_MOVIMENTO";
  else status = "OK";

  return { data: dia.data, status, achados };
}

export function resumirConciliacao(dias: ConciliacaoDoDia[]): Record<StatusDoDia, number> {
  const resumo: Record<StatusDoDia, number> = { OK: 0, ERRO: 0, ALERTA: 0, SEM_MOVIMENTO: 0, NAO_VERIFICAVEL: 0 };
  for (const d of dias) resumo[d.status] += 1;
  return resumo;
}
