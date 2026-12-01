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

// ─── Período (vários meses) ───────────────────────────────────────────────────

export type BaseDoMes = "CMV_REAL" | "COMPRAS";

/** O que a consolidação precisa de cada mês (o histórico do painel já traz isso). */
export type MesDoPeriodo = {
  mes: string;
  faturamento: number;
  compras: number;
  base: BaseDoMes;
  realizadoPercentual: number | null;
  alvoPercentual: number | null;
  alertaPercentual: number | null;
  status: StatusMeta;
};

export type ConsolidadoDoPeriodo = {
  faturamento: number;
  compras: number;
  /** Compras ÷ faturamento do período inteiro. */
  comprasSobreFaturamento: number | null;
  /**
   * CMV do período: o custo de cada mês (realizado % × faturamento, pelo CMV real quando o mês tem ciclo)
   * somado e dividido pelo faturamento somado. Não é a média dos percentuais: mês fraco não pesa igual a mês forte.
   */
  realizadoPercentual: number | null;
  /** Custo em R$ que o realizado representa (base do percentual acima). */
  custoConsiderado: number;
  /** Meta e alerta ponderados pelo faturamento de cada mês; null se algum mês com faturamento ficou sem meta. */
  meta: { alvoPercentual: number; alertaPercentual: number } | null;
  status: StatusMeta;
  placar: { verde: number; amarelo: number; vermelho: number; semMeta: number };
  /** Quantos meses usaram o CMV real do ciclo e quantos ficaram em compras ÷ faturamento. */
  meses: { total: number; cmvReal: number; compras: number };
};

/** Junta os meses de um período num número só, ponderando pelo faturamento. */
export function consolidarPeriodo(meses: MesDoPeriodo[]): ConsolidadoDoPeriodo {
  const comFaturamento = meses.filter((m) => m.faturamento > 0);
  const faturamento = meses.reduce((a, m) => a + m.faturamento, 0);
  const compras = meses.reduce((a, m) => a + m.compras, 0);
  const medidos = comFaturamento.filter((m) => m.realizadoPercentual != null);
  const custoConsiderado = medidos.reduce((a, m) => a + ((m.realizadoPercentual as number) / 100) * m.faturamento, 0);
  const faturamentoMedido = medidos.reduce((a, m) => a + m.faturamento, 0);
  const realizadoPercentual = percentualDe(custoConsiderado, faturamentoMedido);

  const todosComMeta = comFaturamento.length > 0 && comFaturamento.every((m) => m.alvoPercentual != null && m.alertaPercentual != null);
  const ponderar = (campo: "alvoPercentual" | "alertaPercentual") =>
    arredondar(comFaturamento.reduce((a, m) => a + (m[campo] as number) * m.faturamento, 0) / faturamento);
  const meta = todosComMeta ? { alvoPercentual: ponderar("alvoPercentual"), alertaPercentual: ponderar("alertaPercentual") } : null;

  // O placar conta só meses que entram no CMV do período (com faturamento); os outros com meta saem como
  // "sem faturamento" na tela (total − placar). Mês com ciclo e faturamento zero não vira verde do nada.
  const contar = (s: StatusMeta) => comFaturamento.filter((m) => m.alvoPercentual != null && m.status === s).length;
  return {
    faturamento: arredondar(faturamento),
    compras: arredondar(compras),
    comprasSobreFaturamento: percentualDe(compras, faturamento),
    realizadoPercentual,
    custoConsiderado: arredondar(custoConsiderado),
    meta,
    status: meta ? classificarMeta(realizadoPercentual, meta.alvoPercentual, meta.alertaPercentual) : "SEM_DADOS",
    placar: { verde: contar("VERDE"), amarelo: contar("AMARELO"), vermelho: contar("VERMELHO"), semMeta: meses.filter((m) => m.alvoPercentual == null).length },
    meses: { total: meses.length, cmvReal: meses.filter((m) => m.base === "CMV_REAL").length, compras: meses.filter((m) => m.base === "COMPRAS").length },
  };
}

/** Meses aaaa-mm de "de" até "ate", inclusive. */
export function mesesEntre(de: string, ate: string): string[] {
  const [a0, m0] = de.split("-").map(Number);
  const [a1, m1] = ate.split("-").map(Number);
  const total = (a1 - a0) * 12 + (m1 - m0) + 1;
  return Array.from({ length: Math.max(0, total) }, (_, i) => {
    const d = new Date(Date.UTC(a0, m0 - 1 + i, 1));
    return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
  });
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
