import { ReceiptText } from "lucide-react";
import { type ButtonHTMLAttributes } from "react";
import "./base";
import "./MesaTile.css";

export type SituacaoDaMesa = "livre" | "ocupada" | "conta";

type MesaTileProps = Omit<ButtonHTMLAttributes<HTMLButtonElement>, "children"> & {
  numero: number;
  situacao: SituacaoDaMesa;
  /** Linhas curtas: tempo, valor, comandas, "dividida · 1 de 3". */
  detalhes?: string[];
  /** Valor da conta, em destaque (só com a mesa em uso). */
  valor?: string;
  /** Uma linha: "24 min · 4 pess.". */
  meta?: string;
  /** Avisos curtos que merecem ficar à vista: "Produção não saiu", "Dividida · 1 de 3". */
  marcas?: string[];
};

const doisDigitos = (n: number) => String(n).padStart(2, "0");

/** Livre: tracejada e escrito "livre". Ocupada: preenchida. Conta pedida: invertida, com ícone. */
export function MesaTile({ numero, situacao, detalhes = [], valor, meta, marcas = [], className = "", ...resto }: MesaTileProps) {
  const estado = situacao === "livre" ? "livre" : situacao === "conta" ? "conta pedida" : "ocupada";
  return (
    <button
      type="button" className={`sh-mesa sh-mesa--${situacao} ${className}`.trim()}
      aria-label={[`Mesa ${numero}`, estado, ...marcas, ...(meta ? [meta] : []), ...(valor ? [valor] : []), ...detalhes].join(", ")}
      {...resto}
    >
      <span className="sh-mesa__numero">{doisDigitos(numero)}</span>
      <span className="sh-mesa__detalhe sh-num">
        {situacao === "livre" && <span>livre</span>}
        {situacao === "conta" && <span><ReceiptText size={14} aria-hidden /> conta pedida</span>}
        {marcas.map((marca) => <span key={marca} className="sh-mesa__marca">{marca}</span>)}
        {detalhes.map((linha) => <span key={linha}>{linha}</span>)}
        {meta && <span className="sh-mesa__meta">{meta}</span>}
      </span>
      {valor && <strong className="sh-mesa__valor sh-num">{valor}</strong>}
    </button>
  );
}
