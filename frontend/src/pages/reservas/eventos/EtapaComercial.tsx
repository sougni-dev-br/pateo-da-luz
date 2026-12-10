// Etapa comercial do evento. A etapa só anda para a frente: por isso toda passagem pede confirmação.
import { useEffect, useState } from "react";

import { mudarEtapa, type FichaDoEvento } from "../../../api/reservationEvents";
import { MOTIVOS_DE_PERDA, type EtapaDoEvento, type MotivoDePerda } from "../../../api/reservations";
import { useSession } from "../../../context/SessionContext";
import { Alert, Button, Select, StatusBadge, TextField } from "../../../design-system";
import { hasPermission } from "../../../lib/permissions";
import { ROTULO_DO_MOTIVO_DE_PERDA, SITUACAO } from "../formato";
import { useGravacao } from "../useGravacao";
import { useEsquecerFalha, type ControleDaSecao } from "./edicao";
import { ETAPA } from "./formato";

type Props = { ficha: FichaDoEvento; podeEditar: boolean; aviso: string | null; controle: ControleDaSecao; onGravando: (gravando: boolean) => void };

export function EtapaComercial({ ficha, podeEditar, aviso, controle, onGravando }: Props) {
  const evento = ficha.event!;
  const { gravando, falha, setFalha, gravar } = useGravacao();
  useEffect(() => {
    onGravando(gravando);
    return () => onGravando(false);
  }, [gravando, onGravando]);
  useEsquecerFalha(controle.outraAberta, setFalha);
  const bloqueado = gravando || controle.bloqueada;
  const passar = (dados: { status: EtapaDoEvento; lostReason?: MotivoDePerda; notes?: string | null }) => gravar(
    () => mudarEtapa(ficha.reservation.id, { updatedAt: evento.updatedAt, ...dados }),
    (nova) => controle.onSalvou(nova, `Etapa: ${ETAPA[nova.event!.commercialStatus].rotulo}.`),
  );
  const avancar = (status: EtapaDoEvento) => {
    if (window.confirm(`Passar o evento para "${ETAPA[status].rotulo}"? Depois não há como voltar de etapa.`)) void passar({ status });
  };
  const carregarAtual = () => {
    setFalha(null);
    controle.onFechar();
    controle.onRecarregar();
  };

  return (
    <section className="rs-secao" aria-labelledby="ev-etapa-titulo">
      <div className="rs-secao-topo">
        <h3 id="ev-etapa-titulo">Etapa comercial</h3>
        <StatusBadge tone={ETAPA[evento.commercialStatus].tom}>{ETAPA[evento.commercialStatus].rotulo}</StatusBadge>
      </div>
      <p className="rs-sub">Reserva: {SITUACAO[ficha.reservation.status].rotulo}.</p>
      {evento.lostReason && (
        <p className="ev-texto">Motivo da perda: {ROTULO_DO_MOTIVO_DE_PERDA[evento.lostReason]}{evento.lostNotes ? ` — ${evento.lostNotes}` : ""}</p>
      )}
      {aviso && <p className="rs-achado" role="status">{aviso}</p>}
      {podeEditar && !controle.aberta && (
        <div className="rs-botoes">
          {evento.nextStatuses.filter((s) => s !== "PERDIDO").map((s) => (
            <Button key={s} variant="secondary" disabled={bloqueado} onClick={() => avancar(s)}>Passar para {ETAPA[s].rotulo}</Button>
          ))}
          {evento.nextStatuses.includes("PERDIDO") && (
            <Button variant="danger" disabled={bloqueado} onClick={() => { setFalha(null); controle.onAbrir(); }}>Dar como perdido</Button>
          )}
        </div>
      )}
      {controle.aberta && <Perda ficha={ficha} gravando={gravando} onVoltar={controle.onFechar} onConfirmar={passar} onPendente={controle.onPendente} />}
      {falha && <Alert tone="error" role="alert">{falha.mensagem}</Alert>}
      {falha?.desatualizada && <div className="rs-botoes"><Button variant="secondary" onClick={carregarAtual}>Carregar a versão atual</Button></div>}
    </section>
  );
}

type PerdaProps = {
  ficha: FichaDoEvento; gravando: boolean; onVoltar: () => void; onPendente: (pendente: boolean) => void;
  onConfirmar: (dados: { status: "PERDIDO"; lostReason: MotivoDePerda; notes: string | null }) => void;
};

function Perda({ ficha, gravando, onVoltar, onConfirmar, onPendente }: PerdaProps) {
  const { user } = useSession();
  const [motivo, setMotivo] = useState<MotivoDePerda | "">("");
  const [detalhe, setDetalhe] = useState("");
  const preenchido = motivo !== "" || detalhe !== "";
  useEffect(() => {
    onPendente(preenchido);
  }, [preenchido, onPendente]);
  const cancelaReserva = ficha.reservation.status === "PRE_RESERVA" || ficha.reservation.status === "CONFIRMADA";
  const sair = () => {
    if (!preenchido || window.confirm("Descartar o que foi preenchido?")) onVoltar();
  };
  const voltar = <Button variant="secondary" onClick={sair}>Voltar</Button>;
  if (cancelaReserva && !hasPermission(user, "reservations", "edit")) {
    return (
      <div className="rs-edicao">
        <p className="rs-aviso">Dar este evento como perdido cancela a reserva: é preciso poder editar Reservas.</p>
        <div className="rs-botoes">{voltar}</div>
      </div>
    );
  }
  return (
    <div className="rs-edicao">
      {cancelaReserva && <p className="rs-aviso">A reserva também será cancelada.</p>}
      <Select label="Motivo da perda" value={motivo} onChange={(e) => setMotivo(e.target.value as MotivoDePerda | "")}
        options={[{ value: "", label: "Escolha" }, ...MOTIVOS_DE_PERDA.map((m) => ({ value: m, label: ROTULO_DO_MOTIVO_DE_PERDA[m] }))]} />
      <TextField label="Detalhe (opcional)" maxLength={300} value={detalhe} onChange={(e) => setDetalhe(e.target.value)} />
      <div className="rs-botoes">
        <Button variant="danger" disabled={gravando || !motivo}
          onClick={() => motivo && onConfirmar({ status: "PERDIDO", lostReason: motivo, notes: detalhe.trim() || null })}>
          Confirmar perda
        </Button>
        {voltar}
      </div>
    </div>
  );
}
