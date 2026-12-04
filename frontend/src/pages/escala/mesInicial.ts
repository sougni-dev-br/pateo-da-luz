const MES = /^(20[2-9]\d)-(0[1-9]|1[0-2])$/;

/** A Escala abre no mês pedido no endereço (?mes=AAAA-MM), como no link do Calendário; senão, no atual. */
export function mesInicial(busca: string, hoje: Date) {
  const pedido = MES.exec(new URLSearchParams(busca).get("mes") ?? "");
  return pedido ? { year: Number(pedido[1]), month: Number(pedido[2]) } : { year: hoje.getFullYear(), month: hoje.getMonth() + 1 };
}

/** Endereço com o mês que as setas escolheram; null quando o mês não está no endereço. */
export function buscaComMes(busca: string, year: number, month: number): string | null {
  const params = new URLSearchParams(busca);
  if (!params.has("mes")) return null;
  params.set("mes", `${year}-${String(month).padStart(2, "0")}`);
  return `?${params}`;
}
