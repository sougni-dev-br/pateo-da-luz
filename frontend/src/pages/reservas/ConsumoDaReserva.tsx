import type { FichaDaReserva, OpcoesDeReserva } from "../../api/reservations";
import { Alert } from "../../design-system";
import { ConsumoLancado } from "./ConsumoLancado";
import { EditorDeConsumo } from "./EditorDeConsumo";

type Props = {
  ficha: FichaDaReserva;
  podeEditar: boolean;
  formas: OpcoesDeReserva["paymentMethods"] | null;
  aviso: string | null;
  travado: boolean;
  onPendente: (pendente: boolean) => void;
  onSalvou: (ficha: FichaDaReserva) => void;
  onRecarregar: () => void;
};

export function ConsumoDaReserva({ ficha, podeEditar, formas, aviso, ...acoes }: Props) {
  const chegou = ficha.status === "CHEGOU" || ficha.status === "CONCLUIDA";
  return (
    <section className="rs-secao" aria-labelledby="rs-consumo-titulo">
      <h3 id="rs-consumo-titulo">Consumo e pagamento</h3>
      {!chegou && <p className="rs-sub">O consumo é lançado depois que o cliente chega.</p>}
      {chegou && (!podeEditar || !formas) && <ConsumoLancado consumo={ficha.consumption} />}
      {chegou && podeEditar && !formas && <p className="rs-sub">Para lançar, é preciso carregar as formas de pagamento.</p>}
      {chegou && podeEditar && formas && <EditorDeConsumo key={ficha.updatedAt} ficha={ficha} formas={formas} {...acoes} />}
      {/* Embaixo, junto do botão de salvar: é onde o operador está olhando. */}
      {aviso && <Alert tone="success" role="status">{aviso}</Alert>}
    </section>
  );
}
