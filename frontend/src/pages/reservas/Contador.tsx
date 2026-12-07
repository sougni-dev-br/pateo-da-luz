import { Minus, Plus } from "lucide-react";
import { useId } from "react";

const MAXIMO = 2000;
const limitar = (n: number) => Math.min(MAXIMO, Math.max(0, Math.trunc(n) || 0));

/** Quantidade de pessoas com botões grandes, para lançar com o polegar. */
type Props = { rotulo: string; valor: number; onChange: (n: number) => void; desabilitado?: boolean };

export function Contador({ rotulo, valor, onChange, desabilitado = false }: Props) {
  const id = useId();
  const nome = rotulo.toLowerCase();
  return (
    <div className="rs-contador">
      <label htmlFor={id}>{rotulo}</label>
      <div className="rs-contador-controle">
        <button type="button" aria-label={`Menos ${nome}`} disabled={desabilitado || valor <= 0} onClick={() => onChange(limitar(valor - 1))}>
          <Minus size={20} aria-hidden="true" />
        </button>
        <input id={id} type="text" inputMode="numeric" pattern="[0-9]*" value={valor} disabled={desabilitado}
          onFocus={(e) => e.target.select()} onChange={(e) => onChange(limitar(Number(e.target.value.replace(/\D/g, ""))))} />
        <button type="button" disabled={desabilitado} aria-label={`Mais ${nome}`} onClick={() => onChange(limitar(valor + 1))}>
          <Plus size={20} aria-hidden="true" />
        </button>
      </div>
    </div>
  );
}
