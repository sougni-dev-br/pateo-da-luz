import "./base";
import "./Pin.css";

/** O servidor exige 6 dígitos (o desenho mostrava 4). */
export const TAMANHO_DO_PIN = 6;

export function PontosPIN({ digitados, total = TAMANHO_DO_PIN }: { digitados: number; total?: number }) {
  return (
    <div className="sh-pontos">
      <div className="sh-pontos__linha" aria-hidden>
        {Array.from({ length: total }, (_, i) => <span key={i} data-cheio={i < digitados || undefined} />)}
      </div>
      <p aria-live="polite">{digitados} de {total} dígitos</p>
    </div>
  );
}
