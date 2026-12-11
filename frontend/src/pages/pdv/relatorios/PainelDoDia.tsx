// Painel do dia (desenho aprovado em docs/design/shine-pdv/relatorios). É uma tela do Shine PDV: cobre a tela inteira,
// com a barra própria, igual no aparelho da loja e quando aberta pelo ERP.
import { Calendar } from "lucide-react";
import { type ReactNode, useState } from "react";

import { painelDoDia, type FiltroDoPainel } from "../../../api/pdvRelatorios";
import { CartoesDoPainel } from "./CartoesDoPainel";
import { Casca } from "./Casca";
import { useRelatorio } from "./useRelatorio";

export { INTERVALO_MINIMO_MS } from "./useRelatorio";

const TURNOS = [{ valor: undefined, rotulo: "Dia todo" }, { valor: 1, rotulo: "1º turno" }, { valor: 2, rotulo: "2º turno" }] as const;
const diaPorExtenso = (dia: string) => new Date(`${dia}T12:00:00Z`).toLocaleDateString("pt-BR", { timeZone: "UTC", weekday: "short", day: "2-digit", month: "2-digit" });

type Props = { aoVoltar: () => void; abas?: ReactNode; aoDetalhar?: (periodo: { de: string; ate: string; turno?: 1 | 2 }) => void };

export function PainelDoDia({ aoVoltar, abas, aoDetalhar }: Props) {
  const [filtro, setFiltro] = useState<FiltroDoPainel>({});
  const { dados: painel, lidoAs, erro, carregar } = useRelatorio(painelDoDia, filtro);
  const escolher = (novo: FiltroDoPainel) => setFiltro(Object.fromEntries(Object.entries(novo).filter(([, v]) => v !== undefined)));
  // Enquanto relê, o dia escolhido continua na tela.
  const dia = filtro.de ?? painel?.periodo.de ?? "";

  return (
    <Casca
      titulo="Painel do dia" aoVoltar={aoVoltar} abas={abas} loja={painel?.loja} lidoAs={lidoAs} turnoAberto={painel?.turnoAberto}
      erro={erro} carregando={!painel} aoTentar={() => void carregar()}
    >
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
      {painel && <CartoesDoPainel painel={painel} aoDetalhar={aoDetalhar && (() => aoDetalhar({ de: painel.periodo.de, ate: painel.periodo.de, ...(filtro.turno ? { turno: filtro.turno } : {}) }))} />}
    </Casca>
  );
}
