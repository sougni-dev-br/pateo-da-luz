import { Check } from "lucide-react";
import { type ButtonHTMLAttributes } from "react";
import "./base";
import "./BotaoAtendente.css";

/** "Maria Clara Souza" → "MS"; "Ana" → "AN". */
export function iniciais(nome: string): string {
  const partes = nome.trim().split(/\s+/).filter(Boolean);
  if (partes.length === 0) return "?";
  const letras = partes.length === 1 ? partes[0].slice(0, 2) : partes[0][0] + partes[partes.length - 1][0];
  return letras.toLocaleUpperCase("pt-BR");
}

type Props = Omit<ButtonHTMLAttributes<HTMLButtonElement>, "children"> & {
  nome: string;
  selecionado?: boolean;
  /** Linha pequena sob o nome (ex.: "bloqueado"). */
  nota?: string;
};

export function BotaoAtendente({ nome, selecionado, nota, className = "", ...resto }: Props) {
  return (
    <button type="button" className={`sh-atendente ${className}`.trim()} aria-pressed={selecionado} {...resto}>
      <span className="sh-atendente__avatar" aria-hidden>{iniciais(nome)}</span>
      <span className="sh-atendente__texto">
        <span>{nome}</span>
        {nota && <span className="sh-atendente__nota">{nota}</span>}
      </span>
      {selecionado && <Check size={20} aria-hidden />}
    </button>
  );
}
