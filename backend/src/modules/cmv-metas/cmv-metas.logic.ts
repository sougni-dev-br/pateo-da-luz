// Regras puras das metas de CMV %: sem banco, para poder testar sem mock.
// O "realizado" aqui é compras ÷ faturamento do mês (proxy do CMV enquanto a contagem não fecha).

export type StatusMeta = "VERDE" | "AMARELO" | "VERMELHO" | "SEM_DADOS";

export type EscopoMeta = "GERAL" | "SETOR" | "DIVISAO";

export type MetaVigencia = {
  id: string;
  escopo: EscopoMeta;
  sectorId: string | null;
  /** Só no escopo DIVISAO (COZINHA, BUFFET, PIZZARIA, BAR, DELIVERY). */
  divisao?: string | null;
  alvoPercentual: number;
  alertaPercentual: number;
  vigenciaInicio: string; // yyyy-mm-dd
  vigenciaFim: string | null;
};

export const arredondar = (valor: number, casas = 2) => {
  const fator = 10 ** casas;
  return Math.round((valor + Number.EPSILON) * fator) / fator;
};

export function percentualDe(parte: number, total: number): number | null {
  if (!Number.isFinite(parte) || !Number.isFinite(total) || total <= 0) return null;
  return arredondar((parte / total) * 100);
}

export function classificarMeta(realizado: number | null, alvo: number, alerta: number): StatusMeta {
  if (realizado == null) return "SEM_DADOS";
  if (realizado > alvo) return "VERMELHO";
  if (realizado >= alerta) return "AMARELO";
  return "VERDE";
}

/** O que distingue metas do mesmo escopo: o setor (SETOR), a divisão (DIVISAO) ou nada (GERAL). */
const chaveDaMeta = (m: MetaVigencia) => (m.escopo === "DIVISAO" ? m.divisao : m.sectorId) ?? null;

/**
 * Meta vigente no dia de referência: a de início mais recente que já começou e ainda não terminou.
 * "chave" é o setor (escopo SETOR) ou a divisão (escopo DIVISAO); null na geral.
 */
export function metaVigente(metas: MetaVigencia[], escopo: EscopoMeta, chave: string | null, dia: string): MetaVigencia | null {
  const candidatas = metas
    .filter((m) => m.escopo === escopo && chaveDaMeta(m) === (chave ?? null))
    .filter((m) => m.vigenciaInicio <= dia && (m.vigenciaFim == null || m.vigenciaFim >= dia))
    .sort((a, b) => b.vigenciaInicio.localeCompare(a.vigenciaInicio));
  return candidatas[0] ?? null;
}

export type EntradaProjecao = {
  comprasAteHoje: number;
  pedidosAbertos: number;
  faturamentoAteHoje: number;
  diasDecorridos: number;
  diasNoMes: number;
  alvoPercentual: number;
};

export type Projecao = {
  faturamentoProjetado: number | null;
  comprasComprometidas: number;
  percentualProjetado: number | null;
  tetoDeCompras: number | null;
  margemParaComprar: number | null;
};

/** Projeta o fim do mês: faturamento no ritmo atual; compras = já feitas + pedidos ainda não recebidos. */
export function projetarMes(e: EntradaProjecao): Projecao {
  const comprasComprometidas = arredondar(e.comprasAteHoje + e.pedidosAbertos);
  const temRitmo = e.diasDecorridos > 0 && e.faturamentoAteHoje > 0;
  if (!temRitmo) return { faturamentoProjetado: null, comprasComprometidas, percentualProjetado: null, tetoDeCompras: null, margemParaComprar: null };
  const faturamentoProjetado = arredondar((e.faturamentoAteHoje / e.diasDecorridos) * e.diasNoMes);
  const tetoDeCompras = arredondar((faturamentoProjetado * e.alvoPercentual) / 100);
  return {
    faturamentoProjetado,
    comprasComprometidas,
    percentualProjetado: percentualDe(comprasComprometidas, faturamentoProjetado),
    tetoDeCompras,
    margemParaComprar: arredondar(tetoDeCompras - comprasComprometidas),
  };
}

/**
 * Valida os percentuais já arredondados a 2 casas, como o banco guarda (Decimal(6,2)): 0,004% vira 0,00
 * e seria recusado pela restrição da tabela com erro 500 — aqui sai como mensagem para o usuário.
 */
export function validarPercentuais(alvo: number, alerta: number): string | null {
  if (!Number.isFinite(alvo) || !Number.isFinite(alerta)) return "Informe a meta e o alerta em %.";
  const a = arredondar(alvo);
  const b = arredondar(alerta);
  if (a <= 0 || a > 100) return "A meta deve ficar entre 0,01 e 100%.";
  if (b <= 0 || b > a) return "O alerta deve ser de pelo menos 0,01% e não passar da meta.";
  return null;
}

/** CmvPeriod.cmvPercentual é guardado como razão (0,58 = 58%); o painel trabalha em pontos percentuais. */
export const razaoParaPercentual = (razao: number): number => arredondar(razao * 100);

// ─── Detalhe dos pedidos de compra na conta ───────────────────────────────────

export type PedidoNaConta = { id: string; codigo: string; status: string; referencia: string; totalCmv: number; faltaCmv: number };
export type DetalhePedidos = {
  /** Entram nos "pedidos em andamento": só o que falta receber da parte de CMV. */
  contados: PedidoNaConta[];
  /** Comprometidos, mas parados há mais que a janela: ficam fora da conta (provável nota sem vínculo ou pedido esquecido). */
  parados: PedidoNaConta[];
  /** Rascunhos ainda não são compromisso: aparecem só para referência. */
  rascunhos: PedidoNaConta[];
};

/** Separa os pedidos pela regra da conta. Pedido sem nada de CMV não aparece (não mexe na meta). */
export function classificarPedidos(pedidos: PedidoNaConta[], comprometidos: readonly string[], inicioDaJanela: string): DetalhePedidos {
  const relevantes = pedidos.filter((p) => p.totalCmv > 0);
  const porData = (a: PedidoNaConta, b: PedidoNaConta) => b.referencia.localeCompare(a.referencia) || a.codigo.localeCompare(b.codigo);
  return {
    contados: relevantes.filter((p) => comprometidos.includes(p.status) && p.referencia >= inicioDaJanela && p.faltaCmv > 0).sort(porData),
    parados: relevantes.filter((p) => comprometidos.includes(p.status) && p.referencia < inicioDaJanela && p.faltaCmv > 0).sort(porData),
    rascunhos: relevantes.filter((p) => p.status === "RASCUNHO").sort(porData),
  };
}
