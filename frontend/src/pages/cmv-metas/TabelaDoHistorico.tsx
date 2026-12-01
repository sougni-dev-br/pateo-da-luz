import type { HistoricoMetaCmv } from "../../api/client";
import { Money, Table } from "../../design-system";
import { pct, Selo } from "./compartilhado";

const ROTULO_BASE = { CMV_REAL: "CMV real", COMPRAS: "compras" } as const;
const DICA_BASE = { CMV_REAL: "CMV real do ciclo contado", COMPRAS: "Compras ÷ faturamento do mês" } as const;

export const nomeDoMes = (mes: string) => {
  const [a, m] = mes.split("-").map(Number);
  return new Date(Date.UTC(a, m - 1, 1)).toLocaleDateString("pt-BR", { month: "long", year: "numeric", timeZone: "UTC" });
};

/** Meta geral × realizado mês a mês, o mais recente primeiro. Mesma tabela no histórico do mês e no período. */
export function TabelaDoHistorico({ historico, rotulo }: { historico: HistoricoMetaCmv[]; rotulo: string }) {
  return (
    <Table className="mt-tabela" aria-label={rotulo}>
      <Table.Head>
        <Table.Row>
          <Table.Th>Mês</Table.Th>
          <Table.Th align="right">Faturamento</Table.Th>
          <Table.Th align="right">Compras</Table.Th>
          <Table.Th align="right">Realizado</Table.Th>
          <Table.Th align="right">Meta</Table.Th>
          <Table.Th>Situação</Table.Th>
        </Table.Row>
      </Table.Head>
      <Table.Body>
        {[...historico].reverse().map((h) => (
          <Table.Row key={h.mes}>
            <Table.Td className="mt-titulo">{nomeDoMes(h.mes)}</Table.Td>
            <Table.Td align="right" data-label="Faturamento"><Money value={h.faturamento} /></Table.Td>
            <Table.Td align="right" data-label="Compras"><Money value={h.compras} /></Table.Td>
            <Table.Td align="right" data-label="Realizado"><span className="mt-celula">{pct(h.realizadoPercentual)}<span className="mt-sub" title={DICA_BASE[h.base]}>{ROTULO_BASE[h.base]}</span></span></Table.Td>
            <Table.Td align="right" data-label="Meta">{pct(h.alvoPercentual)}</Table.Td>
            <Table.Td data-label="Situação"><Selo status={h.status} temMeta={h.alvoPercentual != null} /></Table.Td>
          </Table.Row>
        ))}
      </Table.Body>
    </Table>
  );
}
