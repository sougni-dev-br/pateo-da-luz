import { Check, Lock } from "lucide-react";
import "./base";
import "./Seletor.css";

export type OpcaoDoSeletor<T extends string> = { valor: T; rotulo: string; bloqueada?: boolean };

/** Segmentado: a opção ativa tem marca de conferido e a bloqueada tem cadeado (não depende só de cor). */
export function Seletor<T extends string>({ rotulo, opcoes, valor, aoMudar }: {
  rotulo: string; opcoes: OpcaoDoSeletor<T>[]; valor: T | null; aoMudar: (valor: T) => void;
}) {
  return (
    <fieldset className="sh-seletor">
      <legend>{rotulo}</legend>
      <div className="sh-seletor__opcoes">
        {opcoes.map((opcao) => {
          const ativa = opcao.valor === valor;
          return (
            <button
              key={opcao.valor} type="button" aria-pressed={ativa} disabled={opcao.bloqueada}
              onClick={() => aoMudar(opcao.valor)}
            >
              {opcao.bloqueada ? <Lock size={18} aria-hidden /> : ativa ? <Check size={18} aria-hidden /> : null}
              {opcao.rotulo}
            </button>
          );
        })}
      </div>
    </fieldset>
  );
}
