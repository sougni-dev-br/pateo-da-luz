import { AlertTriangle, CheckCircle2, Info, XCircle } from "lucide-react";
import { type ReactNode } from "react";
import "./base";
import "./Aviso.css";

export type TomDoAviso = "sucesso" | "aviso" | "erro" | "neutro";

const ICONES = { sucesso: CheckCircle2, aviso: AlertTriangle, erro: XCircle, neutro: Info };

/** Status sempre com cor, ícone e texto. Erro é anunciado na hora pelo leitor de tela. */
export function Aviso({ tom = "neutro", titulo, icone, children }: {
  tom?: TomDoAviso; titulo: string; icone?: ReactNode; children?: ReactNode;
}) {
  const Icone = ICONES[tom];
  return (
    <div className={`sh-aviso sh-aviso--${tom}`} role={tom === "erro" ? "alert" : "status"}>
      <span className="sh-aviso__icone">{icone ?? <Icone size={22} aria-hidden />}</span>
      <div className="sh-aviso__texto">
        <p className="sh-aviso__titulo">{titulo}</p>
        {children && <div className="sh-aviso__detalhe">{children}</div>}
      </div>
    </div>
  );
}
