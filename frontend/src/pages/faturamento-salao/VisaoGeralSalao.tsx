import type { RevenueEntry } from "../../api/client";
import { Card, EmptyState, KpiCard, Money, PanelEyebrow, Table, useFormatCurrency } from "../../design-system";
import { formatDate, formatNumber, formatPercent } from "../../utils/format";
import { dividir, pessoasCompletas, toNumber, variacao, visaoDoTurno, NOME_DO_TURNO, type Totais, type TotaisDoTurno, type Turno } from "./logica";

type Props = {
  totais: Totais;
  anteriores: Totais;
  turno: Turno;
  comparar: boolean;
  ultimoDia: RevenueEntry | null;
};

const percent = (parte: number, total: number) => (total > 0 ? (parte / total) * 100 : 0);

export function VisaoGeralSalao({ totais, anteriores, turno, comparar, ultimoDia }: Props) {
  const fmt = useFormatCurrency();
  const visao = visaoDoTurno(totais, turno);
  const antes = visaoDoTurno(anteriores, turno);
  const sufixo = turno === "all" ? "" : ` (${NOME_DO_TURNO[turno]})`;
  const tmMesa = dividir(visao.bruto, visao.mesas);
  const tmPessoa = dividir(visao.bruto, visao.pessoas);

  if (totais.dias === 0) {
    return (
      <Card>
        <EmptyState title="Nenhum dia do salão neste período" description="Mude o período ou os filtros. Se deveria haver dados, confira o agente na PDVTOUCH." />
      </Card>
    );
  }

  return (
    <div className="fatsalao-painel">
      <div className="fatsalao-kpis">
        <KpiCard
          label={`Faturamento bruto${sufixo}`}
          moneyValue={visao.bruto}
          sub={`${totais.dias} dia${totais.dias === 1 ? "" : "s"} · média ${fmt(visao.bruto / totais.dias)}/dia · inclui serviço`}
          delta={variacao(visao.bruto, antes.bruto, comparar)}
        />
        <KpiCard label={`Serviço (10%)${sufixo}`} moneyValue={visao.servico} sub="Vai para os garçons" delta={variacao(visao.servico, antes.servico, comparar)} />
        <KpiCard label={`Faturamento líquido${sufixo}`} moneyValue={visao.liquido} sub="Fica para a casa (bruto − serviço)" delta={variacao(visao.liquido, antes.liquido, comparar)} />
        <KpiCard
          label={`Mesas atendidas${sufixo}`}
          value={formatNumber(visao.mesas)}
          sub={tmMesa === null ? "Sem mesas no período" : `Ticket médio ${fmt(tmMesa)} por mesa`}
          delta={variacao(visao.mesas, antes.mesas, comparar)}
        />
        <KpiCard
          label={`Pessoas atendidas${sufixo}`}
          value={visao.pessoas === null ? "—" : formatNumber(visao.pessoas)}
          sub={tmPessoa === null ? "Algum dia do período veio sem o número de pessoas" : `Ticket médio ${fmt(tmPessoa)} por pessoa`}
          delta={visao.pessoas === null || antes.pessoas === null ? null : variacao(visao.pessoas, antes.pessoas, comparar)}
        />
        <KpiCard
          label={ultimoDia ? `Último dia (${formatDate(ultimoDia.date)})` : "Último dia"}
          moneyValue={ultimoDia ? toNumber(ultimoDia.grossAmount) : 0}
          sub={ultimoDia ? volume(Number(ultimoDia.tickets ?? 0), ultimoDia.peopleServed) : "Sem dados"}
        />
      </div>

      {comparar && <p className="fatsalao-nota">Variação contra o mesmo intervalo de datas do mês anterior, com os mesmos filtros.</p>}

      {turno === "all" && (
        <Card>
          <PanelEyebrow>Por turno</PanelEyebrow>
          <h2 className="fatsalao-card-titulo">Almoço e jantar</h2>
          <Table>
            <Table.Head>
              <Table.Row>
                <Table.Th>Turno</Table.Th>
                <Table.Th align="right">Bruto</Table.Th>
                <Table.Th align="right">% do bruto</Table.Th>
                <Table.Th align="right">Mesas</Table.Th>
                <Table.Th align="right">Pessoas</Table.Th>
                <Table.Th align="right">TM/mesa</Table.Th>
                <Table.Th align="right">TM/pessoa</Table.Th>
              </Table.Row>
            </Table.Head>
            <Table.Body>
              <LinhaDoTurno nome="Almoço" turno={totais.turno1} dias={totais.dias} brutoTotal={totais.bruto} />
              <LinhaDoTurno nome="Jantar" turno={totais.turno2} dias={totais.dias} brutoTotal={totais.bruto} />
            </Table.Body>
          </Table>
        </Card>
      )}

      <FormasDePagamento totais={totais} />
    </div>
  );
}

function volume(mesas: number, pessoas: number | null | undefined): string {
  const textoMesas = `${formatNumber(mesas)} mesa${mesas === 1 ? "" : "s"}`;
  return pessoas == null ? textoMesas : `${textoMesas} · ${formatNumber(pessoas)} pessoa${pessoas === 1 ? "" : "s"}`;
}

function ValorOuTraco({ value }: { value: number | null }) {
  return value === null ? <span className="fatsalao-traco">—</span> : <Money value={value} />;
}

function LinhaDoTurno({ nome, turno, dias, brutoTotal }: { nome: string; turno: TotaisDoTurno; dias: number; brutoTotal: number }) {
  const pessoas = pessoasCompletas(turno.pessoas, turno.pessoasInformadas, dias);
  return (
    <Table.Row>
      <Table.Td><strong>{nome}</strong></Table.Td>
      <Table.Td align="right"><Money value={turno.bruto} /></Table.Td>
      <Table.Td align="right">{formatPercent(percent(turno.bruto, brutoTotal))}</Table.Td>
      <Table.Td align="right">{formatNumber(turno.mesas)}</Table.Td>
      <Table.Td align="right">{pessoas === null ? "—" : formatNumber(pessoas)}</Table.Td>
      <Table.Td align="right"><ValorOuTraco value={dividir(turno.bruto, turno.mesas)} /></Table.Td>
      <Table.Td align="right"><ValorOuTraco value={dividir(turno.bruto, pessoas)} /></Table.Td>
    </Table.Row>
  );
}

function FormasDePagamento({ totais }: { totais: Totais }) {
  const formas = [
    { nome: "Pix", valor: totais.pix },
    { nome: "Crédito", valor: totais.credito },
    { nome: "Débito", valor: totais.debito },
    { nome: "Dinheiro", valor: totais.dinheiro },
    { nome: "Voucher (vale-refeição)", valor: totais.voucher }
  ];
  const total = formas.reduce((soma, f) => soma + f.valor, 0);
  return (
    <Card>
      <PanelEyebrow>Recebimento</PanelEyebrow>
      <h2 className="fatsalao-card-titulo">Formas de pagamento</h2>
      <Table>
        <Table.Head>
          <Table.Row>
            <Table.Th>Forma</Table.Th>
            <Table.Th align="right">Valor</Table.Th>
            <Table.Th>% do recebido</Table.Th>
          </Table.Row>
        </Table.Head>
        <Table.Body>
          {formas.map((f) => {
            const pct = percent(f.valor, total);
            return (
              <Table.Row key={f.nome}>
                <Table.Td>{f.nome}</Table.Td>
                <Table.Td align="right"><Money value={f.valor} /></Table.Td>
                <Table.Td>
                  <span className="fatsalao-celula-barra">
                    <span className="fatsalao-barra" aria-hidden>
                      <span className="fatsalao-barra-preenchimento" style={{ width: `${Math.min(100, pct)}%` }} />
                    </span>
                    {formatPercent(pct)}
                  </span>
                </Table.Td>
              </Table.Row>
            );
          })}
        </Table.Body>
      </Table>
    </Card>
  );
}
