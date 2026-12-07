import { History } from "lucide-react";
import { useState } from "react";

import { pdv, type EventoDaTrilha } from "../../api/pdv";
import { Alert } from "../../design-system";
import { useAcao } from "./useAcao";

/** Uma linha da trilha: "19:42 · Pessoa lançou 2× Prato · PC do salão". */
export function linhaDoEvento(e: EventoDaTrilha) {
  const quem = e.operador ?? "Sistema";
  const supervisor = e.supervisor ? ` (autorizado por ${e.supervisor})` : "";
  return `${quem} ${e.acao}${e.detalhe ? ` ${e.detalhe}` : ""}${supervisor}`;
}

/** Aba "Histórico" da conta: tudo que aconteceu nela, quem fez e de qual terminal. Carrega quando abre. */
export function HistoricoDaConta({ pedidoId }: { pedidoId: string }) {
  const [aberto, setAberto] = useState(false);
  const [eventos, setEventos] = useState<EventoDaTrilha[] | null>(null);
  const { ocupado, erro, rodar } = useAcao();

  async function alternar() {
    const abrir = !aberto;
    setAberto(abrir);
    if (abrir) await rodar(async () => setEventos(await pdv.historicoDaConta(pedidoId)));
  }

  return (
    <section className="pdv-historico" aria-label="Histórico da conta">
      <button type="button" className="pdv-link pdv-link-discreto" aria-expanded={aberto} onClick={() => void alternar()}>
        <History size={14} aria-hidden /> {aberto ? "Esconder o histórico" : "Ver o histórico da conta"}
      </button>
      {aberto && (
        <>
          {erro && <Alert tone="error">{erro}</Alert>}
          {ocupado && !eventos && <p className="pdv-muted">Carregando…</p>}
          {eventos?.length === 0 && <p className="pdv-muted">Nada registrado nesta conta.</p>}
          {eventos && eventos.length > 0 && (
            <ol className="pdv-trilha">
              {eventos.map((e) => (
                <li key={e.id}>
                  <time dateTime={e.em}>{e.hora}</time>
                  <span>{linhaDoEvento(e)}</span>
                  {e.terminal && <small>{e.terminal}</small>}
                </li>
              ))}
            </ol>
          )}
        </>
      )}
    </section>
  );
}
