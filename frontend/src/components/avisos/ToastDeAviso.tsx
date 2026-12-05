import { X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { Aviso } from "../../api/avisos";
import { resumoCurto } from "../../lib/avisos";
import { IconeDoAviso } from "./IconeDoAviso";
import "./avisos.css";

export const DURACAO_DO_TOAST_MS = 6_000;

type Props = {
  avisos: Aviso[];
  onExibido: (ids: string[]) => void;
  onAbrir: (aviso: Aviso) => void;
  onAbrirPainel: () => void;
  onFechar: () => void;
};

/** Um toast só: vários avisos de destaque viram um resumo que abre o painel. */
export function ToastDeAviso({ avisos, onExibido, onAbrir, onAbrirPainel, onFechar }: Props) {
  const [parado, setParado] = useState(false);
  const exibidos = useRef(new Set<string>());
  const aoFechar = useRef(onFechar);
  aoFechar.current = onFechar;
  const ids = avisos.map((aviso) => aviso.id).join(",");

  useEffect(() => {
    const novos = ids.split(",").filter((id) => id && !exibidos.current.has(id));
    if (novos.length === 0) return;
    novos.forEach((id) => exibidos.current.add(id));
    onExibido(novos);
  }, [ids, onExibido]);

  useEffect(() => {
    if (parado) return;
    const relogio = window.setTimeout(() => aoFechar.current(), DURACAO_DO_TOAST_MS);
    return () => window.clearTimeout(relogio);
  }, [ids, parado]);

  const [primeiro] = avisos;
  if (!primeiro) return null;
  const varios = avisos.length > 1;

  return (
    <div
      className="avisos-toast"
      role="status"
      onMouseEnter={() => setParado(true)}
      onMouseLeave={() => setParado(false)}
      onFocus={() => setParado(true)}
      onBlur={() => setParado(false)}
    >
      <button type="button" className="avisos-toast-corpo" onClick={() => varios ? onAbrirPainel() : onAbrir(primeiro)}>
        <IconeDoAviso tipo={primeiro.type} />
        <span className="avisos-item-textos">
          <strong>{varios ? `${avisos.length} novos avisos` : primeiro.title}</strong>
          <span>{varios ? avisos.map((aviso) => aviso.title).join(" · ") : resumoCurto(primeiro.body)}</span>
        </span>
      </button>
      <button type="button" className="avisos-fechar" aria-label="Fechar notificação" onClick={onFechar}>
        <X size={16} aria-hidden />
      </button>
    </div>
  );
}
