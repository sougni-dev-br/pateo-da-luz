import { ArrowLeftRight } from "lucide-react";
import type { CanalDosViloes, InsumoVilao } from "../../../api/client";
import { TEXTOS_DO_CANAL } from "./canaisDosViloes";
import { Button, Money, StatusBadge, Table } from "../../../design-system";
import { pct, sentidoDoEfeito } from "./regrasDoRadar";
import { ROTULO_DA_CLASSE, pesoEmPct } from "./regrasDosViloes";

type Props = { insumos: InsumoVilao[]; canal: CanalDosViloes; onSimular: (insumo: { productId: string; name: string }) => void };

const TOM_DA_CLASSE = { VILAO: "danger", HEROI: "success", CARO_ESTAVEL: "neutral", NEUTRO: "neutral" } as const;
const ROTULO_DA_SITUACAO = { SUBIU: "Subiu", CAIU: "Caiu", ESTAVEL: "Estável" } as const;
const TOM_DA_SITUACAO = { SUBIU: "danger", CAIU: "success", ESTAVEL: "neutral" } as const;

/** "a alta custou R$ 200" / "a queda poupou R$ 80": diz o que o preço fez com o custo dos pratos. */
function EfeitoNosPratos({ valor }: { valor: number | null }) {
  if (valor == null) return <span className="ri-efeito ri-efeito--igual" title="Sem compras suficientes para comparar o preço">sem histórico</span>;
  const sentido = sentidoDoEfeito(valor);
  if (sentido === "igual") return <span className="ri-efeito ri-efeito--igual">—</span>;
  return (
    <span className={`ri-efeito ri-efeito--${sentido === "mais" ? "alta" : "queda"}`}>
      {sentido === "mais" ? "a alta custou" : "a queda poupou"} <Money value={Math.abs(valor)} decimals={0} />
    </span>
  );
}

export function TabelaDeInsumosVilao({ insumos, canal, onSimular }: Props) {
  return (
    <Table className="ri-tabela" aria-label={`Insumos nos pratos do ${TEXTOS_DO_CANAL[canal].nome}`}>
      <Table.Head>
        <Table.Row>
          <Table.Th minWidth={200}>Insumo</Table.Th>
          <Table.Th align="right" title="Custo do insumo nos pratos vendidos nos últimos 30 dias fechados">Gasto no mês</Table.Th>
          <Table.Th align="right">Preço</Table.Th>
          <Table.Th align="right" title="Quanto a variação de preço mudou o custo dos pratos no mês">Efeito nos pratos</Table.Th>
          <Table.Th minWidth={180}>Pesa mais em</Table.Th>
          <Table.Th align="right">Fichas</Table.Th>
          <Table.Th>Classe</Table.Th>
          <Table.Th actions><span className="ri-so-leitor">Ações</span></Table.Th>
        </Table.Row>
      </Table.Head>
      <Table.Body>
        {insumos.map((i) => (
          <Table.Row key={i.productId}>
            <Table.Td className="ri-titulo"><strong>{i.name}</strong></Table.Td>
            <Table.Td align="right" data-label="Gasto no mês"><Money value={i.gastoNoMes} decimals={0} /></Table.Td>
            <Table.Td align="right" data-label="Preço">
              {i.situacao && i.variacao != null
                ? <StatusBadge tone={TOM_DA_SITUACAO[i.situacao]}>{ROTULO_DA_SITUACAO[i.situacao]} {pct(i.variacao)}</StatusBadge>
                : <span className="ri-efeito ri-efeito--igual">sem histórico</span>}
            </Table.Td>
            <Table.Td align="right" data-label="Efeito nos pratos"><EfeitoNosPratos valor={i.efeitoNoMes} /></Table.Td>
            <Table.Td data-label="Pesa mais em">{i.maiorPeso.name} <small className="ri-un">({pesoEmPct(i.maiorPeso.pct)} do custo)</small></Table.Td>
            <Table.Td align="right" data-label="Fichas">{i.fichas}</Table.Td>
            <Table.Td data-label="Classe"><StatusBadge tone={TOM_DA_CLASSE[i.classe]}>{ROTULO_DA_CLASSE[i.classe]}</StatusBadge></Table.Td>
            <Table.Td actions>
              <Button variant="secondary" size="sm" leadingIcon={<ArrowLeftRight size={14} />} onClick={() => onSimular({ productId: i.productId, name: i.name })} aria-label={`Simular troca de ${i.name}`}>
                Simular troca
              </Button>
            </Table.Td>
          </Table.Row>
        ))}
      </Table.Body>
    </Table>
  );
}
