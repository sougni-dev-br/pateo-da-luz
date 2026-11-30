import type { LinhaDoRadar } from "../../../api/client";
import { EmptyState, Money, StatusBadge } from "../../../design-system";
import { pct } from "./regrasDoRadar";

type Props = { linhas: LinhaDoRadar[]; onSimular: (linha: LinhaDoRadar) => void };

const ROTULO = { SUBIU: "Subiu", CAIU: "Caiu", ESTAVEL: "Estável" } as const;
// Preço alto é ruim: subir é perigo, cair é oportunidade.
const TOM = { SUBIU: "danger", CAIU: "success", ESTAVEL: "neutral" } as const;

const data = (iso: string) => iso.slice(5).split("-").reverse().join("/");

export function TabelaDoRadar({ linhas, onSimular }: Props) {
  if (linhas.length === 0) {
    return <EmptyState title="Nenhum insumo nesse filtro" description="Só entram insumos com compra nos últimos 30 dias e pelo menos 2 compras antes disso." />;
  }
  return (
    <div className="ri-tabela-rolagem">
      <table className="ri-tabela">
        <thead>
          <tr>
            <th scope="col">Insumo</th>
            <th scope="col" className="ri-num">Antes</th>
            <th scope="col" className="ri-num">Agora</th>
            <th scope="col" className="ri-num">Variação</th>
            <th scope="col" className="ri-num" title="Gasto nos últimos 30 dias">Gasto 30 dias</th>
            <th scope="col" className="ri-num" title="Quanto a variação de preço custou (+) ou poupou (−) nos últimos 30 dias">Efeito no mês</th>
            <th scope="col"><span className="ri-so-leitor">Ações</span></th>
          </tr>
        </thead>
        <tbody>
          {linhas.map((l) => (
            <tr key={l.productId}>
              <th scope="row" className="ri-nome">
                {l.name}
                <small>{l.category ?? ""} · última compra {data(l.ultimaCompra)}</small>
              </th>
              <td className="ri-num"><Money value={l.precoBase} /><small>/{l.unit ?? "un"}</small></td>
              <td className="ri-num"><Money value={l.precoRecente} /><small>/{l.unit ?? "un"}</small></td>
              <td className="ri-num"><StatusBadge tone={TOM[l.situacao]}>{ROTULO[l.situacao]} {pct(l.variacao)}</StatusBadge></td>
              <td className="ri-num"><Money value={l.gastoRecente} decimals={0} /></td>
              <td className={`ri-num ri-efeito ri-efeito--${l.impacto > 0 ? "alta" : "queda"}`}><Money value={l.impacto} decimals={0} /></td>
              <td><button type="button" className="ri-link" onClick={() => onSimular(l)}>Simular troca</button></td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
