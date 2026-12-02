import { ArrowLeftRight } from "lucide-react";
import type { CanalDosViloes, PratoVilao } from "../../../api/client";
import { TEXTOS_DO_CANAL } from "./canaisDosViloes";
import { Button, Money, StatusBadge, Table } from "../../../design-system";
import { pctDoCmv, rotuloDosPontos, subiuCmv } from "./regrasDosViloes";

type Props = { pratos: PratoVilao[]; canal: CanalDosViloes; cmvMedioPct: number | null; onSimular: (insumo: { productId: string; name: string }) => void };

function Cmv({ prato }: { prato: PratoVilao }) {
  const pontos = rotuloDosPontos(prato.deltaCmvPontos);
  return (
    <span className="ri-preco">
      <strong>{pctDoCmv(prato.cmvPct)}</strong>
      {pontos && (
        <small className={`ri-un ${subiuCmv(prato) ? "ri-efeito--alta" : ""}`} title={prato.cmvAntesPct != null ? `Era ${pctDoCmv(prato.cmvAntesPct)} com os preços de antes` : undefined}>
          {pontos}
        </small>
      )}
    </span>
  );
}

/** Quanto o prato custou do mês acima (+) ou abaixo (−) do que custaria com o CMV médio do canal. */
function AcimaDaMedia({ valor }: { valor: number }) {
  if (Math.abs(valor) < 0.5) return <span className="ri-efeito ri-efeito--igual">na média</span>;
  return (
    <span className={`ri-efeito ri-efeito--${valor > 0 ? "alta" : "queda"}`}>
      <Money value={Math.abs(valor)} decimals={0} /> {valor > 0 ? "acima" : "abaixo"}
    </span>
  );
}

export function TabelaDePratosVilao({ pratos, canal, cmvMedioPct, onSimular }: Props) {
  const textos = TEXTOS_DO_CANAL[canal];
  return (
    <Table className="ri-tabela" aria-label={`Pratos do ${textos.nome} com custo e vendas do mês`}>
      <Table.Head>
        <Table.Row>
          <Table.Th minWidth={200}>Prato</Table.Th>
          <Table.Th align="right" title="Custo da porção sobre o preço de venda; a diferença em pontos compara com os preços de antes do último mês">CMV</Table.Th>
          <Table.Th align="right">Vendidas</Table.Th>
          <Table.Th align="right" title={cmvMedioPct != null ? `Custo do mês menos o que o prato custaria com o CMV médio do ${textos.nome} (${pctDoCmv(cmvMedioPct)})` : undefined}>Em relação à média</Table.Th>
          <Table.Th align="right" title="Receita menos custo dos pratos vendidos no mês">Margem no mês</Table.Th>
          <Table.Th minWidth={180}>Principal causa</Table.Th>
          <Table.Th actions><span className="ri-so-leitor">Ações</span></Table.Th>
        </Table.Row>
      </Table.Head>
      <Table.Body>
        {pratos.map((p) => (
          <Table.Row key={p.dishId}>
            <Table.Td className="ri-titulo">
              <strong>{p.name}</strong>
              <small>{textos.rotuloDoPreco} <Money value={p.precoVenda} /> · custo <Money value={p.custoPorPorcao} /> por porção</small>
            </Table.Td>
            <Table.Td align="right" data-label="CMV"><Cmv prato={p} /></Table.Td>
            <Table.Td align="right" data-label="Vendidas">{p.porcoesNoMes.toLocaleString("pt-BR", { maximumFractionDigits: 0 })}</Table.Td>
            <Table.Td align="right" data-label="Em relação à média"><AcimaDaMedia valor={p.acimaDaMediaNoMes} /></Table.Td>
            <Table.Td align="right" data-label="Margem no mês"><Money value={p.margemNoMes} decimals={0} /></Table.Td>
            <Table.Td data-label="Principal causa">
              {p.principalCausa
                ? <>{p.principalCausa.name} <small className="ri-un">+<Money value={p.principalCausa.porPorcao} /> por porção</small></>
                : <span className="ri-efeito ri-efeito--igual">—</span>}
            </Table.Td>
            <Table.Td actions>
              {p.principalCausa && (
                <Button
                  variant="secondary" size="sm" leadingIcon={<ArrowLeftRight size={14} />}
                  onClick={() => p.principalCausa && onSimular({ productId: p.principalCausa.productId, name: p.principalCausa.name })}
                  aria-label={`Simular troca de ${p.principalCausa.name}`}
                >
                  Simular troca
                </Button>
              )}
            </Table.Td>
          </Table.Row>
        ))}
      </Table.Body>
    </Table>
  );
}
