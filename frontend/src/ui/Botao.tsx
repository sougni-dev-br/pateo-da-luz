import { forwardRef, type ButtonHTMLAttributes, type ReactNode } from "react";
import "./base";
import "./Botao.css";

export type BotaoProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  variante?: "primario" | "secundario" | "escuro" | "perigo" | "fantasma";
  /** M 48, G 56, XG 64 (dinheiro e turno). */
  tamanho?: "m" | "g" | "xg";
  icone?: ReactNode;
  /** Ocupa a largura toda. */
  cheio?: boolean;
};

/** Botão só com ícone precisa de `aria-label`; ele fica 48 × 48. */
export const Botao = forwardRef<HTMLButtonElement, BotaoProps>(function Botao(
  { variante = "primario", tamanho = "m", icone, cheio, className = "", children, type = "button", ...resto }, ref
) {
  const classes = [
    "sh-botao", `sh-botao--${variante}`, `sh-botao--${tamanho}`,
    cheio && "sh-botao--cheio", icone && !children && "sh-botao--icone", className
  ].filter(Boolean).join(" ");
  return (
    <button ref={ref} type={type} className={classes} {...resto}>
      {icone}
      {children}
    </button>
  );
});
