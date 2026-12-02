// O que falta para o número do delivery estar inteiro: pedidos ainda sem itens e vendas que não viraram prato.
import { AlertTriangle, Info } from "lucide-react";
import type { ResumoDoDelivery } from "../../../api/client";

const inteiro = (n: number) => n.toLocaleString("pt-BR", { maximumFractionDigits: 0 });
const unidades = (n: number) => `${inteiro(n)} ${n === 1 ? "unidade vendida" : "unidades vendidas"}`;

export function AvisoDeImportacao({ delivery }: { delivery: ResumoDoDelivery }) {
  if (delivery.pedidosComItens >= delivery.pedidosNoPeriodo) return null;
  return (
    <div className="ri-veredito ri-veredito--warning" role="note">
      <AlertTriangle size={18} aria-hidden="true" />
      <span>
        Só <strong>{inteiro(delivery.pedidosComItens)} de {inteiro(delivery.pedidosNoPeriodo)}</strong> pedidos da 99 do período já têm os itens importados.
        {" "}Vendas, gasto e efeito aparecem menores que o real; a importação continua de madrugada.
      </span>
    </div>
  );
}

export function VendasDeFora({ delivery }: { delivery: ResumoDoDelivery }) {
  const { unidadesSemPrato, unidadesSemFicha, unidadesComPrecoDoCardapio, itensSemPrato } = delivery;
  if (unidadesSemPrato === 0 && unidadesSemFicha === 0 && unidadesComPrecoDoCardapio === 0) return null;
  return (
    <p className="ri-ajuda ri-cobertura">
      <Info size={14} aria-hidden="true" />{" "}
      {unidadesSemPrato > 0 && (
        <>
          {unidades(unidadesSemPrato)} sem prato ligado no ERP
          {itensSemPrato.length > 0 && <> (mais vendidos: {itensSemPrato.map((i) => `${i.name} × ${inteiro(i.quantity)}`).join(", ")})</>}.{" "}
        </>
      )}
      {unidadesSemFicha > 0 && <>{unidades(unidadesSemFicha)} de pratos sem ficha no cardápio do delivery.{" "}</>}
      {unidadesComPrecoDoCardapio > 0 && <>{unidades(unidadesComPrecoDoCardapio)} sem preço no pedido: valeu o preço do cardápio.</>}
    </p>
  );
}
