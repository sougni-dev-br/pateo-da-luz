import { CalendarHeart, CalendarClock, StickyNote, Ticket, Users, UtensilsCrossed, type LucideIcon } from "lucide-react";

import type { CalendarLayer, CalendarSource } from "../../api/client";
import { Alert, Button } from "../../design-system";
import { CAMADAS, fontesEm, ressalvasDe } from "./logica";

const ICONES: Record<CalendarLayer, LucideIcon> = {
  anotacoes: StickyNote, datas: CalendarHeart, eventos: Ticket, folgas: Users, reservas: UtensilsCrossed, prazos: CalendarClock,
};

type Props = { fontes: CalendarSource[]; escondidas: CalendarLayer[]; aoAlternar: (camada: CalendarLayer) => void; aoRecarregar: () => void };

/** Botões das camadas disponíveis. O que não aparece é dito por extenso: nunca some em silêncio. */
export function Camadas({ fontes, escondidas, aoAlternar, aoRecarregar }: Props) {
  const semPermissao = fontesEm(fontes, "sem_permissao");
  const indisponiveis = fontesEm(fontes, "indisponivel");
  const comErro = fontesEm(fontes, "erro");
  return (
    <section className="cal-camadas" aria-label="Camadas do calendário">
      <div className="cal-chips">
        {fontes.filter((f) => f.estado === "ok").map(({ camada }) => {
          const Icone = ICONES[camada];
          return (
            <button key={camada} type="button" className={`cal-chip cal-camada-${camada}`} aria-pressed={!escondidas.includes(camada)} onClick={() => aoAlternar(camada)}>
              <Icone size={14} aria-hidden />
              {CAMADAS[camada].nome}
            </button>
          );
        })}
      </div>
      {semPermissao && <p className="cal-nota">Sem permissão para ver: {semPermissao}.</p>}
      {indisponiveis && <p className="cal-nota">Ainda indisponível: {indisponiveis}.</p>}
      {ressalvasDe(fontes).map((r) => <p key={r} className="cal-nota">{r}</p>)}
      {comErro && (
        <Alert tone="warning">
          Não carregou: {comErro}. O restante está completo. <Button variant="secondary" size="sm" onClick={aoRecarregar}>Tentar de novo</Button>
        </Alert>
      )}
    </section>
  );
}
