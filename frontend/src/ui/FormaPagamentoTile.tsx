import { Check } from "lucide-react";
import { type ReactNode } from "react";
import "./base";
import "./FormaPagamentoTile.css";

export function FormaPagamentoTile({ rotulo, icone, selecionada, desabilitada, aoEscolher }: {
  rotulo: string; icone: ReactNode; selecionada: boolean; desabilitada?: boolean; aoEscolher: () => void;
}) {
  return (
    <button type="button" className="sh-forma" aria-pressed={selecionada} disabled={desabilitada} onClick={aoEscolher}>
      {icone}
      <span>{rotulo}</span>
      {selecionada && <Check className="sh-forma__marca" size={20} aria-hidden />}
    </button>
  );
}
