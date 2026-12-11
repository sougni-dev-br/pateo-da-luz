// Painel do dia (desenho aprovado em docs/design/shine-pdv/relatorios). É uma tela do Shine PDV: cobre a tela inteira,
// com a barra própria, igual no aparelho da loja e quando aberta pelo ERP.
import { Calendar } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";

import { painelDoDia, type FiltroDoPainel, type PainelDoPdv } from "../../../api/pdvRelatorios";
import { Aviso, BarraTopo, Botao } from "../../../ui";
import { useAoVivo } from "../useAoVivo";
import { mensagemDe } from "../useAcao";
import { CartoesDoPainel } from "./CartoesDoPainel";
import "./painel.css";

/** Com o salão cheio há gravação a toda hora: o painel relê no máximo uma vez neste intervalo. */
export const INTERVALO_MINIMO_MS = 15_000;

const TURNOS = [{ valor: undefined, rotulo: "Dia todo" }, { valor: 1, rotulo: "1º turno" }, { valor: 2, rotulo: "2º turno" }] as const;
const diaPorExtenso = (dia: string) => new Date(`${dia}T12:00:00Z`).toLocaleDateString("pt-BR", { timeZone: "UTC", weekday: "short", day: "2-digit", month: "2-digit" });

function usePainel(filtro: FiltroDoPainel) {
  const [painel, setPainel] = useState<PainelDoPdv | null>(null);
  const [lidoAs, setLidoAs] = useState("");
  const [erro, setErro] = useState<string | null>(null);
  const pedido = useRef(0);
  const ultima = useRef(0);
  const espera = useRef<number>();

  const carregar = useCallback(async () => {
    const este = ++pedido.current;
    ultima.current = Date.now();
    try {
      const lido = await painelDoDia(filtro);
      if (este !== pedido.current) return; // o filtro mudou enquanto este vinha
      setPainel(lido);
      setLidoAs(new Date().toLocaleTimeString("pt-BR", { timeZone: "America/Sao_Paulo", hour: "2-digit", minute: "2-digit" }));
      setErro(null);
    } catch (falha) {
      if (este === pedido.current) setErro(mensagemDe(falha));
    }
  }, [filtro]);

  useEffect(() => {
    setPainel(null);
    setErro(null);
    void carregar();
    return () => window.clearTimeout(espera.current);
  }, [carregar]);

  useAoVivo(() => {
    window.clearTimeout(espera.current);
    espera.current = window.setTimeout(() => void carregar(), Math.max(0, ultima.current + INTERVALO_MINIMO_MS - Date.now()));
  });

  return { painel, lidoAs, erro, carregar };
}

export function PainelDoDia({ aoVoltar }: { aoVoltar: () => void }) {
  const [filtro, setFiltro] = useState<FiltroDoPainel>({});
  const { painel, lidoAs, erro, carregar } = usePainel(filtro);
  const escolher = (novo: FiltroDoPainel) => setFiltro(Object.fromEntries(Object.entries(novo).filter(([, v]) => v !== undefined)));
  // Enquanto relê, o dia escolhido continua na tela.
  const dia = filtro.de ?? painel?.periodo.de ?? "";

  return (
    <main className="sh sh-painel">
      <BarraTopo
        titulo="Painel do dia"
        subtitulo={[painel?.loja, lidoAs && `atualizado às ${lidoAs}`].filter(Boolean).join(" · ") || undefined}
        aoVoltar={aoVoltar}
        chips={painel?.turnoAberto && <span className="sh-chip sh-chip--ok">{painel.turnoAberto.numero}º turno aberto</span>}
      />
      <div className="sh-painel__miolo">
        <div className="sh-painel__filtros">
          <label className="sh-painel__dia">
            <Calendar size={20} aria-hidden />
            <span>{dia ? `${painel && dia === painel.hoje ? "Hoje, " : ""}${diaPorExtenso(dia)}` : "Dia"}</span>
            <input type="date" aria-label="Dia" value={dia} max={painel?.hoje} onChange={(e) => escolher({ ...filtro, de: e.target.value || undefined })} />
          </label>
          <div className="sh-painel__turnos" role="group" aria-label="Turno">
            {TURNOS.map((t) => (
              <button key={t.rotulo} type="button" aria-pressed={filtro.turno === t.valor} onClick={() => escolher({ ...filtro, turno: t.valor })}>{t.rotulo}</button>
            ))}
          </div>
        </div>
        {erro && <Aviso tom="erro" titulo={erro}><Botao variante="secundario" onClick={() => void carregar()}>Tentar de novo</Botao></Aviso>}
        {!painel && !erro && <p role="status">Carregando…</p>}
        {painel && <CartoesDoPainel painel={painel} />}
      </div>
    </main>
  );
}
