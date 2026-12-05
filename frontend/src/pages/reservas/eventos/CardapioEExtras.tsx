import { Pencil } from "lucide-react";

import type { FichaDoEvento, ItemDoEvento } from "../../../api/reservationEvents";
import { Button, Money } from "../../../design-system";
import { EditarItens } from "./EditarItens";
import type { ControleDaSecao } from "./edicao";

type Props = { ficha: FichaDoEvento; podeEditar: boolean; editaValores: boolean; aviso: string | null; controle: ControleDaSecao };

export function CardapioEExtras({ ficha, podeEditar, editaValores, aviso, controle }: Props) {
  const evento = ficha.event!;
  const cardapio = evento.items.filter((i) => i.kind === "CARDAPIO");
  const extras = evento.items.filter((i) => i.kind === "EXTRA");
  return (
    <section className="rs-secao" aria-labelledby="ev-itens-titulo">
      <div className="rs-secao-topo">
        <h3 id="ev-itens-titulo">Cardápio e extras</h3>
        {podeEditar && !controle.aberta && (
          <Button variant="secondary" size="sm" leadingIcon={<Pencil size={16} aria-hidden="true" />} disabled={controle.bloqueada} onClick={controle.onAbrir}>
            Editar cardápio e extras
          </Button>
        )}
      </div>
      {aviso && <p className="rs-achado" role="status">{aviso}</p>}
      {controle.aberta ? (
        <EditarItens ficha={ficha} editaValores={editaValores} controle={controle} />
      ) : (
        <>
          {evento.items.length === 0 && <p className="rs-vazio">Nenhum item no cardápio e nenhum extra.</p>}
          <Grupo titulo="Cardápio" itens={cardapio} />
          <Grupo titulo="Extras" itens={extras} />
        </>
      )}
    </section>
  );
}

function Grupo({ titulo, itens }: { titulo: string; itens: ItemDoEvento[] }) {
  if (itens.length === 0) return null;
  return (
    <>
      <h4 className="rs-subtitulo">{titulo}</h4>
      <ul className="ev-linhas">
        {itens.map((i, n) => (
          <li key={`${i.description}-${n}`} className="ev-linha">
            <span className="ev-linha-texto">
              <strong>{i.description}</strong>
              <small>
                {i.quantity.toLocaleString("pt-BR")} un.
                {i.unitPrice != null && <> × <Money value={i.unitPrice} /></>}
              </small>
            </span>
            {i.subtotal != null && <Money value={i.subtotal} />}
          </li>
        ))}
      </ul>
    </>
  );
}
