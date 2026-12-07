import { Plus, X } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import "./ObservacaoExpansivel.css";

export type ObservacaoExpansivelProps = {
  value: string;
  onChange: (valor: string) => void;
  /** Texto do botão fechado. */
  rotulo?: string;
  placeholder?: string;
  maxLength?: number;
  /** Começa aberta quando já há texto. */
  disabled?: boolean;
};

/**
 * Observação opcional que só aparece quando pedida: um "+" vira campo de texto. Fechar limpa.
 * Padrão do ERP para "observação via +": a tela fica limpa e quem precisa abre.
 */
export function ObservacaoExpansivel({ value, onChange, rotulo = "Observação", placeholder, maxLength = 140, disabled }: ObservacaoExpansivelProps) {
  const [aberta, setAberta] = useState(value !== "");
  const campo = useRef<HTMLInputElement>(null);
  const id = useId();
  const pediuAbrir = useRef(false);

  useEffect(() => {
    if (aberta && pediuAbrir.current) campo.current?.focus();
    pediuAbrir.current = false;
  }, [aberta]);

  if (!aberta) {
    return (
      <button type="button" className="ds-obs-abrir" disabled={disabled} onClick={() => { pediuAbrir.current = true; setAberta(true); }}>
        <Plus size={14} aria-hidden /> {rotulo}
      </button>
    );
  }
  return (
    <div className="ds-obs">
      <label htmlFor={id} className="ds-obs-rotulo">{rotulo}</label>
      <div className="ds-obs-linha">
        <input
          ref={campo} id={id} className="ds-obs-campo" value={value} maxLength={maxLength} placeholder={placeholder} disabled={disabled}
          onChange={(e) => onChange(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Escape" && value === "") { e.stopPropagation(); setAberta(false); } }}
        />
        <button type="button" className="ds-obs-fechar" aria-label={`Remover ${rotulo.toLowerCase()}`} disabled={disabled} onClick={() => { onChange(""); setAberta(false); }}>
          <X size={14} aria-hidden />
        </button>
      </div>
    </div>
  );
}
