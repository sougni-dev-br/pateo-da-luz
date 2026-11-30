import { ArrowLeftRight } from "lucide-react";
import type { LinhaDoRadar } from "../../../api/client";
import { Button, Money, StatusBadge, Table } from "../../../design-system";
import { MIN_COMPRAS_CONFIAVEIS, diaMes, nomeDaCategoria, pct, porUnidade, sentidoDoEfeito } from "./regrasDoRadar";

type Props = { linhas: LinhaDoRadar[]; onSimular: (linha: LinhaDoRadar) => void };

const ROTULO = { SUBIU: "Subiu", CAIU: "Caiu", ESTAVEL: "Estável" } as const;
// Preço alto é ruim: subir é alerta, cair é oportunidade.
const TOM = { SUBIU: "danger", CAIU: "success", ESTAVEL: "neutral" } as const;

/** "R$ 324 a mais" / "R$ 552 a menos" / "—": o sinal sozinho não diz nada a quem está na cozinha. */
function EfeitoNoMes({ valor }: { valor: number }) {
  const sentido = sentidoDoEfeito(valor);
  if (sentido === "igual") return <span className="ri-efeito ri-efeito--igual">—</span>;
  return (
    <span className={`ri-efeito ri-efeito--${sentido === "mais" ? "alta" : "queda"}`}>
      <Money value={Math.abs(valor)} decimals={0} /> a {sentido}
    </span>
  );
}

export function TabelaDoRadar({ linhas, onSimular }: Props) {
  return (
    <Table className="ri-tabela" aria-label="Insumos com a variação de preço">
      <Table.Head>
        <Table.Row>
          <Table.Th minWidth={220}>Insumo</Table.Th>
          <Table.Th align="right" title="Média ponderada do que se pagou nos 90 dias anteriores ao último mês">Média antes</Table.Th>
          <Table.Th align="right" title="Média ponderada do que se pagou nos últimos 30 dias">Últimos 30 dias</Table.Th>
          <Table.Th align="right">Variação</Table.Th>
          <Table.Th align="right" title="Quanto se gastou com o insumo nos últimos 30 dias">Gasto no mês</Table.Th>
          <Table.Th align="right" title="Quanto a variação de preço custou a mais (ou poupou) nas compras dos últimos 30 dias">Pagou no mês</Table.Th>
          <Table.Th actions><span className="ri-so-leitor">Ações</span></Table.Th>
        </Table.Row>
      </Table.Head>
      <Table.Body>
        {linhas.map((l) => {
          const poucaCompra = l.comprasRecentes < MIN_COMPRAS_CONFIAVEIS;
          return (
            <Table.Row key={l.productId}>
              <Table.Td className="ri-titulo">
                <strong>{l.name}</strong>
                <small>
                  {nomeDaCategoria(l.category)} · {l.comprasRecentes} {l.comprasRecentes === 1 ? "compra" : "compras"} no mês · última {diaMes(l.ultimaCompra)}
                </small>
                {poucaCompra && (
                  <small className="ri-pouca" title="Uma compra só no mês: pode ser um preço fora do comum, não uma tendência.">Pouca compra no mês</small>
                )}
              </Table.Td>
              <Table.Td align="right" data-label="Média antes"><span className="ri-preco"><Money value={l.precoBase} /><small className="ri-un">{porUnidade(l.unit)}</small></span></Table.Td>
              <Table.Td align="right" data-label="Últimos 30 dias"><span className="ri-preco"><Money value={l.precoRecente} /><small className="ri-un">{porUnidade(l.unit)}</small></span></Table.Td>
              <Table.Td align="right" data-label="Variação"><StatusBadge tone={TOM[l.situacao]}>{ROTULO[l.situacao]} {pct(l.variacao)}</StatusBadge></Table.Td>
              <Table.Td align="right" data-label="Gasto no mês"><Money value={l.gastoRecente} decimals={0} /></Table.Td>
              <Table.Td align="right" data-label="Pagou no mês"><EfeitoNoMes valor={l.impacto} /></Table.Td>
              <Table.Td actions>
                <Button variant="secondary" size="sm" leadingIcon={<ArrowLeftRight size={14} />} onClick={() => onSimular(l)} aria-label={`Simular troca de ${l.name}`}>
                  Simular troca
                </Button>
              </Table.Td>
            </Table.Row>
          );
        })}
      </Table.Body>
    </Table>
  );
}
