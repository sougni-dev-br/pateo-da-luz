import { RefreshCw, Send } from "lucide-react";
import { useCallback, useEffect, useState } from "react";

import { pdv, type EnvioDoResumo, type EnviosDoTurno, type OpcoesDaTrilha } from "../../api/pdv";
import { Alert, Button, EmptyState, TextField } from "../../design-system";
import { ROTULO_ENVIO } from "./ResumoDoPdv";
import { useAcao } from "./useAcao";

const CANAL = { AVISO: "Aviso no ERP", WHATSAPP: "WhatsApp", EMAIL: "E-mail" } as const;
const quando = (iso: string | null) => (iso ? new Date(iso).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo", dateStyle: "short", timeStyle: "short" }) : "");

/** Hoje em São Paulo, "AAAA-MM-DD". */
export const hojeEmSaoPaulo = () => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(new Date());

function ListaDeEnvios({ envios }: { envios: EnvioDoResumo[] }) {
  if (envios.length === 0) return <p className="pdv-muted">Nenhum envio registrado ainda.</p>;
  return (
    <ul className="pdv-lista-simples">
      {envios.map((e) => (
        <li key={e.id} className={`pdv-envio pdv-envio-${e.status.toLowerCase()}`}>
          <span>
            {e.destinatario ?? "Ninguém cadastrado"}{e.canal ? ` · ${CANAL[e.canal]}` : ""}
            {e.erro && <small> · {e.erro}</small>}
          </span>
          <strong>{ROTULO_ENVIO[e.status]}{e.tentativas > 1 ? ` (${e.tentativas} tentativas)` : ""}{e.enviadoEm ? ` · ${quando(e.enviadoEm)}` : ""}</strong>
        </li>
      ))}
    </ul>
  );
}

function EnviosDeUmTurno({ turnoId, numero, podeReenviar }: { turnoId: string; numero: number; podeReenviar: boolean }) {
  const [envios, setEnvios] = useState<EnviosDoTurno | null>(null);
  const { ocupado, erro, rodar } = useAcao();
  const carregar = useCallback(() => rodar(async () => setEnvios(await pdv.enviosDoTurno(turnoId))), [rodar, turnoId]);
  useEffect(() => { void carregar(); }, [carregar]);
  const pendente = envios?.turno.some((e) => e.status === "FALHOU" || e.status === "PULADO") ?? false;

  return (
    <section className="pdv-cartao" aria-label={`Resumo do ${numero}º turno`}>
      <h3>{numero}º turno</h3>
      {erro && <Alert tone="error">{erro}</Alert>}
      {envios && !envios.turnoFechado && <p className="pdv-muted">O resumo sai quando o turno fecha (todos os caixas conferidos).</p>}
      {envios?.turnoFechado && <ListaDeEnvios envios={envios.turno} />}
      {envios?.turnoFechado && podeReenviar && (
        <Button size="sm" variant={pendente ? "primary" : "secondary"} leadingIcon={<RefreshCw size={14} aria-hidden />} disabled={ocupado}
          onClick={() => void rodar(async () => setEnvios(await pdv.reenviarResumo(turnoId)))}>
          {ocupado ? "Enviando…" : "Reenviar resumo"}
        </Button>
      )}
      {envios?.turnoFechado && podeReenviar && <p className="pdv-muted">Reenviar manda só o que falhou ou ficou pulado; o que já chegou não se repete.</p>}
    </section>
  );
}

/** Resumos de um dia: cada turno fechado e o resumo do dia, com a situação de cada envio. */
/** Abre no dia operacional do turno aberto (depois da meia-noite ainda é o dia anterior); sem turno, hoje. */
export function ResumosEnviados({ podeReenviar, diaDoTurno }: { podeReenviar: boolean; diaDoTurno?: string | null }) {
  const [dia, setDia] = useState(() => diaDoTurno ?? hojeEmSaoPaulo());
  const [opcoes, setOpcoes] = useState<OpcoesDaTrilha | null>(null);
  const [doDia, setDoDia] = useState<EnvioDoResumo[] | null>(null);
  const { ocupado, erro, rodar } = useAcao();

  const carregar = useCallback(() => rodar(async () => {
    const o = await pdv.opcoesDaTrilha(dia);
    setOpcoes(o);
    setDoDia(o.turnos[0] ? (await pdv.enviosDoTurno(o.turnos[0].id)).doDia : []);
  }), [rodar, dia]);
  useEffect(() => { if (/^\d{4}-\d{2}-\d{2}$/.test(dia)) void carregar(); }, [carregar, dia]);

  const diaFechado = Boolean(opcoes?.turnos.length) && opcoes!.turnos.every((t) => t.status === "FECHADO");
  return (
    <div className="pdv-resumos">
      <div className="pdv-filtros">
        <TextField label="Dia" type="date" value={dia} max={hojeEmSaoPaulo()} onChange={(e) => setDia(e.target.value)} />
      </div>
      {erro && <Alert tone="error">{erro}</Alert>}
      {opcoes?.turnos.length === 0 && <EmptyState title="Nenhum turno neste dia" description="Escolha outro dia." />}
      {opcoes && opcoes.turnos.length > 0 && (
        <div className="pdv-turno-grade">
          {opcoes.turnos.map((t) => <EnviosDeUmTurno key={t.id} turnoId={t.id} numero={t.numero} podeReenviar={podeReenviar} />)}
          <section className="pdv-cartao" aria-label="Resumo do dia">
            <h3>Resumo do dia</h3>
            {!diaFechado && <p className="pdv-muted">Sai quando todos os turnos do dia estiverem fechados.</p>}
            {doDia && diaFechado && <ListaDeEnvios envios={doDia} />}
            {diaFechado && podeReenviar && (
              <Button size="sm" variant="secondary" leadingIcon={<Send size={14} aria-hidden />} disabled={ocupado}
                onClick={() => void rodar(async () => setDoDia(await pdv.enviarResumoDoDia(dia)))}>
                {ocupado ? "Enviando…" : doDia?.length ? "Reenviar resumo do dia" : "Enviar resumo do dia"}
              </Button>
            )}
            {diaFechado && <p className="pdv-muted">Com um turno só no dia, o resumo do dia sai quando o turno do dia seguinte abre, ou por aqui.</p>}
          </section>
        </div>
      )}
    </div>
  );
}
