import { Check, Delete } from "lucide-react";
import type { PointerEvent } from "react";

const DIGITOS = ["7", "8", "9", "4", "5", "6", "1", "2", "3"];

/**
 * Acrescenta uma tecla ao texto do campo. Número inteiro: só dígitos, até `maximo` caracteres.
 * Valor em reais: uma vírgula só e no máximo 2 casas depois dela; vírgula no começo vira "0,".
 * Se o teclado físico pôs ponto como decimal ("50.5"), ele vira vírgula antes, para "50.5" + "0" não virar milhar.
 */
export function teclarNoTexto(atual: string, tecla: string, { decimal = false, maximo = 9 } = {}): string {
  const texto = decimal && /^\d+\.\d{0,2}$/.test(atual) ? atual.replace(".", ",") : atual;
  if (tecla === ",") {
    if (!decimal || texto.includes(",")) return texto;
    return `${texto || "0"},`;
  }
  if (!/^\d$/.test(tecla) || texto.length >= maximo) return texto;
  const [, centavos] = texto.split(",");
  if (centavos !== undefined && centavos.length >= 2) return texto;
  return texto === "0" ? tecla : texto + tecla;
}

// Tocar na tecla não tira o foco do campo: o Enter do teclado físico continua indo para o campo.
const manterFoco = (e: PointerEvent<HTMLButtonElement>) => e.preventDefault();

type Props = {
  /** Nome do campo que o teclado preenche, para o leitor de tela ("Teclado do número da mesa"). */
  rotulo: string;
  aoTeclar: (tecla: string) => void;
  aoApagar: () => void;
  aoLimpar: () => void;
  aoConfirmar?: () => void;
  comVirgula?: boolean;
  desabilitado?: boolean;
  /** Trava só o OK (ex.: enquanto a mesa abre); os dígitos seguem valendo. */
  okDesabilitado?: boolean;
  textoDoOk?: string;
};

/** Teclado numérico na tela, para terminal de toque. O teclado físico continua valendo no campo ao lado. */
export function TecladoNumerico({ rotulo, aoTeclar, aoApagar, aoLimpar, aoConfirmar, comVirgula = false, desabilitado = false, okDesabilitado = false, textoDoOk = "OK" }: Props) {
  const tecla = (t: string, classe?: string) => (
    <button key={t} type="button" className={classe} onPointerDown={manterFoco} onClick={() => aoTeclar(t)} disabled={desabilitado}>{t}</button>
  );
  return (
    <div className="pdv-teclado" role="group" aria-label={`Teclado: ${rotulo}`}>
      <div className="pdv-teclado-digitos">
        {DIGITOS.map((t) => tecla(t))}
        {comVirgula ? <>{tecla("0", "pdv-teclado-zero-curto")}{tecla(",")}</> : tecla("0", "pdv-teclado-zero")}
      </div>
      <div className="pdv-teclado-acoes">
        <button type="button" onPointerDown={manterFoco} onClick={aoApagar} disabled={desabilitado} aria-label="Apagar o último"><Delete size={18} aria-hidden /> Apagar</button>
        <button type="button" onPointerDown={manterFoco} onClick={aoLimpar} disabled={desabilitado}>Limpar</button>
        {aoConfirmar && (
          <button type="button" className="pdv-teclado-ok" onPointerDown={manterFoco} onClick={aoConfirmar} disabled={desabilitado || okDesabilitado}>
            <Check size={18} aria-hidden /> {textoDoOk}
          </button>
        )}
      </div>
    </div>
  );
}
