// Consumo já gravado, só para leitura: tabela no computador, cartões no celular.
import type { ConsumoDaMesa } from "../../api/reservations";
import { Money } from "../../design-system";
import { TotaisDaMesa } from "./TotaisDaMesa";

const quantos = (n: number) => n.toLocaleString("pt-BR", { maximumFractionDigits: 3 });

export function ConsumoLancado({ consumo }: { consumo: ConsumoDaMesa }) {
  return (
    <>
      {consumo.items.length === 0 && <p className="rs-vazio">Nenhum item lançado.</p>}
      {consumo.items.length > 0 && (
        <>
          <div className="table-wrap rs-tabela">
            <table aria-label="Itens consumidos">
              <thead><tr><th>Item</th><th>Qtd.</th><th>Preço</th><th>Subtotal</th></tr></thead>
              <tbody>
                {consumo.items.map((i, n) => (
                  <tr key={n}><td>{i.description}</td><td>{quantos(i.quantity)}</td><td><Money value={i.unitPrice} /></td><td><Money value={i.subtotal} /></td></tr>
                ))}
              </tbody>
            </table>
          </div>
          <ul className="rs-cartoes" aria-label="Itens consumidos em cartões">
            {consumo.items.map((i, n) => (
              <li key={n} className="rs-cartao">
                <strong className="rs-cartao-nome">{i.description}</strong>
                <div className="rs-cartao-dados"><span>{quantos(i.quantity)} × <Money value={i.unitPrice} /></span><span><Money value={i.subtotal} /></span></div>
              </li>
            ))}
          </ul>
        </>
      )}
      {consumo.payments.length > 0 && (
        <ul className="rs-recebidos" aria-label="Pagamentos do fechamento">
          {consumo.payments.map((p, n) => <li key={n}><span>{p.methodLabel}</span> <Money value={p.amount} /></li>)}
        </ul>
      )}
      {consumo.pdvSaleRef && <p className="rs-sub">Venda no PDV: {consumo.pdvSaleRef}</p>}
      <TotaisDaMesa totais={consumo} />
    </>
  );
}
