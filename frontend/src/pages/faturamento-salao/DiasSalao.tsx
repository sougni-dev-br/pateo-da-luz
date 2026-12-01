import { useState } from "react";
import type { RevenueEntry } from "../../api/client";
import { Button, Card, EmptyState, Money, PanelEyebrow, Table } from "../../design-system";
import { formatDate, formatNumber } from "../../utils/format";
import { dividir, toNumber } from "./logica";

const POR_PAGINA = 10;

type Props = {
  /** Dias já filtrados, do mais recente para o mais antigo. */
  dias: RevenueEntry[];
  rotuloDoPeriodo: string;
};

/** Um dia por linha. A paginação volta a 10 linhas quando o filtro muda (a tela remonta este componente). */
export function DiasSalao({ dias, rotuloDoPeriodo }: Props) {
  const [visiveis, setVisiveis] = useState(POR_PAGINA);
  const naTela = dias.slice(0, visiveis);
  const restantes = dias.length - visiveis;

  return (
    <Card>
      <PanelEyebrow>Dias importados do PDV</PanelEyebrow>
      <h2 className="fatsalao-card-titulo">{rotuloDoPeriodo}</h2>
      {dias.length === 0 ? (
        <EmptyState title="Nenhum dia com estes filtros" description="Mude o período, os dias da semana ou o turno." />
      ) : (
        <>
          <p className="fatsalao-nota">
            <strong>Bruto</strong> é o total pago pelo cliente, com os 10% de serviço. <strong>Serviço</strong> vai para os garçons.{" "}
            <strong>Líquido</strong> fica para a casa.
          </p>
          <Table>
            <Table.Head>
              <Table.Row>
                <Table.Th>Data</Table.Th>
                <Table.Th align="right">Mesas</Table.Th>
                <Table.Th align="right">Pessoas</Table.Th>
                <Table.Th align="right">Bruto</Table.Th>
                <Table.Th align="right">Almoço</Table.Th>
                <Table.Th align="right">Jantar</Table.Th>
                <Table.Th align="right">Serviço</Table.Th>
                <Table.Th align="right">Líquido</Table.Th>
                <Table.Th align="right">TM/mesa</Table.Th>
                <Table.Th align="right">TM/pessoa</Table.Th>
              </Table.Row>
            </Table.Head>
            <Table.Body>
              {naTela.map((dia) => (
                <LinhaDoDia key={dia.id} dia={dia} />
              ))}
            </Table.Body>
          </Table>
          <div className="fatsalao-rodape">
            <span className="fatsalao-nota">
              Mostrando {naTela.length} de {dias.length} dia{dias.length === 1 ? "" : "s"}
            </span>
            {restantes > 0 && (
              <Button variant="secondary" size="sm" onClick={() => setVisiveis((n) => n + POR_PAGINA)}>
                Ver mais {Math.min(POR_PAGINA, restantes)} dias
              </Button>
            )}
            {restantes <= 0 && dias.length > POR_PAGINA && (
              <Button variant="secondary" size="sm" onClick={() => setVisiveis(POR_PAGINA)}>
                Ver menos
              </Button>
            )}
          </div>
        </>
      )}
    </Card>
  );
}

function LinhaDoDia({ dia }: { dia: RevenueEntry }) {
  const bruto = toNumber(dia.grossAmount);
  const mesas = Number(dia.tickets ?? 0);
  const tmMesa = dividir(bruto, mesas);
  const tmPessoa = dividir(bruto, dia.peopleServed ?? null);
  return (
    <Table.Row>
      <Table.Td>
        {formatDate(dia.date)}
        {dia.weekdayName && <span className="fatsalao-celula-sub">{dia.weekdayName.toLowerCase()}</span>}
      </Table.Td>
      <Table.Td align="right">{formatNumber(mesas)}</Table.Td>
      <Table.Td align="right">{dia.peopleServed != null ? formatNumber(dia.peopleServed) : "—"}</Table.Td>
      <Table.Td align="right"><strong><Money value={bruto} /></strong></Table.Td>
      <Table.Td align="right">
        <Money value={toNumber(dia.salesFirstShift)} />
        <span className="fatsalao-celula-sub">{volume(dia.ticketsFirstShift, dia.peopleFirstShift)}</span>
      </Table.Td>
      <Table.Td align="right">
        <Money value={toNumber(dia.salesSecondShift)} />
        <span className="fatsalao-celula-sub">{volume(dia.ticketsSecondShift, dia.peopleSecondShift)}</span>
      </Table.Td>
      <Table.Td align="right"><Money value={toNumber(dia.serviceAmount)} /></Table.Td>
      <Table.Td align="right"><Money value={toNumber(dia.netAmount)} /></Table.Td>
      <Table.Td align="right">{tmMesa === null ? "—" : <Money value={tmMesa} />}</Table.Td>
      <Table.Td align="right">{tmPessoa === null ? "—" : <Money value={tmPessoa} />}</Table.Td>
    </Table.Row>
  );
}

/** Dias importados antes de existir a coluna de pessoas trazem null: omitir é honesto, "0 pessoas" mentiria. */
function volume(mesas: number | null | undefined, pessoas: number | null | undefined): string {
  const m = Number(mesas ?? 0);
  const textoMesas = `${formatNumber(m)} mesa${m === 1 ? "" : "s"}`;
  return pessoas == null ? textoMesas : `${textoMesas} · ${formatNumber(pessoas)} pess.`;
}
