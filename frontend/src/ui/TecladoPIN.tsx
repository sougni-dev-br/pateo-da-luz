import { Delete } from "lucide-react";
import { useEffect, useRef } from "react";
import { Botao } from "./Botao";
import { PontosPIN, TAMANHO_DO_PIN } from "./PontosPIN";
import "./Pin.css";

/**
 * Teclado do PIN: 3 × 4 com teclas de 64 px. Aceita o teclado físico (PC).
 * Os dígitos digitados nunca aparecem na tela, só os pontos.
 */
export function TecladoPIN({ valor, aoMudar, aoConfirmar, ocupado, rotuloConfirmar = "Confirmar", total = TAMANHO_DO_PIN, automatico = false }: {
  valor: string;
  aoMudar: (valor: string) => void;
  aoConfirmar: () => void;
  ocupado?: boolean;
  rotuloConfirmar?: string;
  total?: number;
  /** Quem usa envia sozinho ao completar: sem o botão de confirmar. */
  automatico?: boolean;
}) {
  const completo = valor.length === total;
  const atual = useRef({ valor, completo, ocupado, aoMudar, aoConfirmar, total });
  atual.current = { valor, completo, ocupado, aoMudar, aoConfirmar, total };

  useEffect(() => {
    function aoTeclar(evento: KeyboardEvent) {
      // O alvo pode ser a própria janela, que não é um elemento.
      const alvo = evento.target instanceof Element ? evento.target : null;
      // Digitando noutro campo (motivo, nome), o teclado do PIN não rouba as teclas.
      if (alvo?.closest("input, textarea, select") || evento.ctrlKey || evento.metaKey || evento.altKey) return;
      const estado = atual.current;
      if (estado.ocupado) return;
      if (/^\d$/.test(evento.key) && estado.valor.length < estado.total) estado.aoMudar(estado.valor + evento.key);
      else if (evento.key === "Backspace") estado.aoMudar(estado.valor.slice(0, -1));
      else if (evento.key === "Enter" && estado.completo && !alvo?.closest("button")) estado.aoConfirmar();
      else return;
      evento.preventDefault();
    }
    window.addEventListener("keydown", aoTeclar);
    return () => window.removeEventListener("keydown", aoTeclar);
  }, []);

  const digitar = (digito: string) => { if (valor.length < total) aoMudar(valor + digito); };

  return (
    <div className="sh-teclado" tabIndex={-1} data-foco-inicial>
      <PontosPIN digitados={valor.length} total={total} />
      <div className="sh-teclado__grade">
        {["1", "2", "3", "4", "5", "6", "7", "8", "9"].map((digito) => (
          <button key={digito} type="button" disabled={ocupado} onClick={() => digitar(digito)}>{digito}</button>
        ))}
        <button type="button" className="sh-teclado__texto" disabled={ocupado || !valor} onClick={() => aoMudar("")}>Limpar</button>
        <button type="button" disabled={ocupado} onClick={() => digitar("0")}>0</button>
        <button type="button" aria-label="Apagar" disabled={ocupado || !valor} onClick={() => aoMudar(valor.slice(0, -1))}>
          <Delete size={26} aria-hidden />
        </button>
      </div>
      {!automatico && <Botao tamanho="xg" cheio disabled={!completo || ocupado} onClick={aoConfirmar}>{rotuloConfirmar}</Botao>}
    </div>
  );
}
