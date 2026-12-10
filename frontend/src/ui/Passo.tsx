import { Minus, Plus } from "lucide-react";
import "./base";
import "./Passo.css";

/** Quantidade: − valor +. Só para o que ainda não foi lançado na conta. */
export function Passo({ valor, aoMudar, minimo = 1, maximo = 999, rotulo }: {
  valor: number; aoMudar: (valor: number) => void; minimo?: number; maximo?: number; rotulo: string;
}) {
  return (
    <div className="sh-passo" role="group" aria-label={rotulo}>
      <button type="button" aria-label={`Diminuir ${rotulo}`} disabled={valor <= minimo} onClick={() => aoMudar(valor - 1)}>
        <Minus size={20} aria-hidden />
      </button>
      <output className="sh-num" aria-live="polite">{valor}</output>
      <button type="button" aria-label={`Aumentar ${rotulo}`} disabled={valor >= maximo} onClick={() => aoMudar(valor + 1)}>
        <Plus size={20} aria-hidden />
      </button>
    </div>
  );
}
