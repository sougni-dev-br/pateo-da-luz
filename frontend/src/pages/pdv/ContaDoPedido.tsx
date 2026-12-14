import { ArrowRightLeft, ChefHat, Gift, MessageSquarePlus, XCircle } from "lucide-react";
import { useState } from "react";

import type { ItemDoPedido, Pedido } from "../../api/pdv";
import { RowMenu } from "../../design-system";
import { centavos, emTexto, reais } from "../../lib/dinheiro";
import { HistoricoDaConta } from "./HistoricoDaConta";

const ROTULO_STATUS: Record<ItemDoPedido["status"], string> = { ATIVO: "", CANCELADO: "Cancelado", PERDA: "Perda" };

export const quantidadeDoItem = (item: Pick<ItemDoPedido, "quantidade" | "unidade">) =>
  item.unidade === "KG" ? `${Number(item.quantidade).toLocaleString("pt-BR", { minimumFractionDigits: 3 })} kg` : `${Number(item.quantidade).toLocaleString("pt-BR")}x`;

type Props = {
  pedido: Pedido;
  editavel: boolean;
  aoCancelarItem: (item: ItemDoPedido) => void;
  aoTransferirItem: (item: ItemDoPedido) => void;
  aoObservar: (item: ItemDoPedido) => void;
  aoCortesia: (item: ItemDoPedido) => void;
};

/** Itens já lançados na conta e os totais. Cancelar pede PIN; item enviado à cozinha vira perda. */
export function ContaDoPedido({ pedido, editavel, aoCancelarItem, aoTransferirItem, aoObservar, aoCortesia }: Props) {
  const [mostrarCancelados, setMostrarCancelados] = useState(false);
  const cancelados = pedido.itens.filter((i) => i.status !== "ATIVO");
  const visiveis = pedido.itens.filter((i) => i.status === "ATIVO" || mostrarCancelados);
  const t = pedido.totais;
  const cortesia = centavos(t.cortesia ?? "0");
  const desconto = centavos(t.desconto) - cortesia;

  return (
    <section className="pdv-conta-itens" aria-label="Itens da conta">
      {visiveis.length === 0 && <p className="pdv-muted">Nenhum item lançado ainda.</p>}
      <ul>
        {visiveis.map((item) => (
          <li key={item.id} className={`pdv-item${item.status !== "ATIVO" ? " pdv-item-inativo" : ""}`}>
            <div className="pdv-item-linha">
              <span className="pdv-item-qtd">{quantidadeDoItem(item)}</span>
              <span className="pdv-item-nome">
                {item.descricao}
                {item.enviadoProducaoEm && <ChefHat size={13} aria-label="Enviado para a produção" className="pdv-item-enviado" />}
                {item.cortesia && item.status === "ATIVO" && <small className="pdv-item-status">Cortesia</small>}
                {item.status !== "ATIVO" && <small className="pdv-item-status">{ROTULO_STATUS[item.status]}</small>}
              </span>
              <span className="pdv-num">{reais(item.valorBruto)}</span>
              {editavel && item.status === "ATIVO" ? (
                <RowMenu
                  label={`Ações de ${item.descricao}`}
                  items={[
                    { label: "Observação", icon: <MessageSquarePlus size={14} aria-hidden />, abreDialogo: true, onClick: () => aoObservar(item) },
                    { label: item.cortesia ? "Tirar a cortesia" : "Cortesia", icon: <Gift size={14} aria-hidden />, abreDialogo: !item.cortesia, onClick: () => aoCortesia(item) },
                    { label: "Transferir para outra conta", icon: <ArrowRightLeft size={14} aria-hidden />, abreDialogo: true, onClick: () => aoTransferirItem(item) },
                    { label: item.enviadoProducaoEm ? "Cancelar (vira perda)" : "Cancelar item", icon: <XCircle size={14} aria-hidden />, tone: "danger", abreDialogo: true, onClick: () => aoCancelarItem(item) },
                  ]}
                />
              ) : <span aria-hidden className="pdv-icone-vazio" />}
            </div>
            {item.modificadores.length > 0 && <p className="pdv-item-mods">{item.modificadores.map((m) => `+ ${m.descricao}${centavos(m.precoAdicional) > 0 ? ` (${reais(m.precoAdicional)})` : ""}`).join(" · ")}</p>}
            {item.posicao ? <p className="pdv-item-mods">Posição {item.posicao}</p> : null}
            {item.ficha ? <p className="pdv-item-mods">Ficha {item.ficha}</p> : null}
            {item.observacao && <p className="pdv-item-obs">“{item.observacao}”</p>}
          </li>
        ))}
      </ul>
      {cancelados.length > 0 && (
        <button type="button" className="pdv-link pdv-link-discreto" onClick={() => setMostrarCancelados((v) => !v)}>
          {mostrarCancelados ? "Esconder" : "Mostrar"} {cancelados.length} cancelado(s)
        </button>
      )}
      <dl className="pdv-totais">
        <div><dt>Subtotal</dt><dd>{reais(t.subtotal)}</dd></div>
        {cortesia > 0 && <div><dt>Cortesia</dt><dd>− {reais(t.cortesia ?? "0")}</dd></div>}
        {desconto > 0 && <div><dt>Desconto</dt><dd>− {reais(emTexto(desconto))}</dd></div>}
        {centavos(t.acrescimo) > 0 && <div><dt>Acréscimo</dt><dd>{reais(t.acrescimo)}</dd></div>}
        <div><dt>Serviço {pedido.taxaServicoRemovida ? "(removido)" : `(${Number(pedido.taxaServicoPercentual).toLocaleString("pt-BR")}%)`}</dt><dd>{reais(t.taxaServico)}</dd></div>
        <div className="pdv-total"><dt>Total</dt><dd>{reais(t.total)}</dd></div>
        {centavos(pedido.situacao.pago) > 0 && <div><dt>Falta pagar</dt><dd>{reais(pedido.situacao.restante)}</dd></div>}
      </dl>
      <HistoricoDaConta key={pedido.id} pedidoId={pedido.id} />
    </section>
  );
}
