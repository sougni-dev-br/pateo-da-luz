import { Minus, Plus } from "lucide-react";
import { useId, useState } from "react";
import "./ObservacaoExpansivel.css";

/** Observação de uma linha de tabela ou cartão: fica atrás do "+" e só aparece onde há o que ler. */
export function ObservacaoExpansivel({ sobre, linhas }: { sobre: string; linhas: string[] }) {
  const [aberta, setAberta] = useState(false);
  const id = useId();
  if (!linhas.length) return null;
  return (
    <div className="obs-expansivel">
      <button type="button" className="obs-botao" aria-expanded={aberta} aria-controls={aberta ? id : undefined}
        aria-label={`Ver observação de ${sobre}`} onClick={() => setAberta((v) => !v)}>
        {aberta ? <Minus size={16} aria-hidden="true" /> : <Plus size={16} aria-hidden="true" />}
      </button>
      {aberta && (
        <ul id={id} className="obs-texto">
          {linhas.map((linha) => <li key={linha}>{linha}</li>)}
        </ul>
      )}
    </div>
  );
}
