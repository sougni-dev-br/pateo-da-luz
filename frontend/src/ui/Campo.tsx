import { AlertCircle } from "lucide-react";
import { forwardRef, useId, type InputHTMLAttributes, type ReactNode } from "react";
import "./base";
import "./Campo.css";

export type CampoProps = InputHTMLAttributes<HTMLInputElement> & {
  rotulo: string;
  ajuda?: ReactNode;
  erro?: string | null;
};

export const Campo = forwardRef<HTMLInputElement, CampoProps>(function Campo(
  { rotulo, ajuda, erro, id, className = "", ...resto }, ref
) {
  const proprio = useId();
  const campoId = id ?? proprio;
  const descricao = erro || ajuda ? `${campoId}-descricao` : undefined;
  return (
    <div className={`sh-campo ${className}`.trim()}>
      <label htmlFor={campoId}>{rotulo}</label>
      <input ref={ref} id={campoId} aria-invalid={erro ? true : undefined} aria-describedby={descricao} {...resto} />
      {erro
        ? <p id={descricao} className="sh-campo__erro" role="alert"><AlertCircle size={16} aria-hidden />{erro}</p>
        : ajuda ? <p id={descricao} className="sh-campo__ajuda">{ajuda}</p> : null}
    </div>
  );
});

/** O mesmo alfabeto do código gerado pelo servidor (sem 0/O, 1/I e L). */
const FORA_DO_CODIGO = /[^ABCDEFGHJKMNPQRSTUVWXYZ23456789]/g;

/** `abcd ef23` vira `ABCD-EF23`: maiúsculas, hífen automático e só o que pode existir num código. */
export function formatarCodigo(texto: string): string {
  const limpo = texto.toUpperCase().replace(FORA_DO_CODIGO, "").slice(0, 8);
  return limpo.length > 4 ? `${limpo.slice(0, 4)}-${limpo.slice(4)}` : limpo;
}

type CampoCodigoProps = Omit<CampoProps, "value" | "onChange"> & {
  valor: string;
  aoMudar: (valor: string) => void;
};

export const CampoCodigo = forwardRef<HTMLInputElement, CampoCodigoProps>(function CampoCodigo(
  { valor, aoMudar, className = "", ...resto }, ref
) {
  return (
    <Campo
      ref={ref}
      className={`sh-campo--codigo ${className}`.trim()}
      value={valor}
      onChange={(e) => aoMudar(formatarCodigo(e.target.value))}
      autoComplete="off"
      autoCapitalize="characters"
      spellCheck={false}
      {...resto}
    />
  );
});
