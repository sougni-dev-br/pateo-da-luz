// Situação da reserva: "Chegou" em um toque e as demais passagens de status.
import { Check } from "lucide-react";
import { useEffect, useState } from "react";

import {
  MOTIVOS_DE_PERDA, desfazerStatus, fazerCheckIn, mudarStatus,
  type FichaDaReserva, type MotivoDePerda, type MudancaDeStatus,
} from "../../api/reservations";
import { useSession } from "../../context/SessionContext";
import { Alert, Button, Select, StatusBadge, Textarea } from "../../design-system";
import { hojeLocalIso } from "../../lib/datas";
import { hasPermission } from "../../lib/permissions";
import { Contador } from "./Contador";
import { ROTULO_DO_MOTIVO_DE_PERDA, SITUACAO, textoDePessoas } from "./formato";
import { useGravacao } from "./useGravacao";

type Props = {
  ficha: FichaDaReserva;
  /** Há algo digitado e não salvo na tela: mudar a situação agora jogaria fora. */
  pendente: boolean;
  onMudou: (ficha: FichaDaReserva) => void;
  onDesatualizada: () => void;
  onGravando: (gravando: boolean) => void;
};

type Painel = "cancelar" | "desfazer" | null;

const MOTIVO_MINIMO = 3;
const MOTIVO_MAXIMO = 300;

export function AcoesDaReserva({ ficha, pendente, onMudou, onDesatualizada, onGravando }: Props) {
  const { user } = useSession();
  const [painel, setPainel] = useState<Painel>(null);
  const [motivo, setMotivo] = useState("");
  const [perda, setPerda] = useState<MotivoDePerda | "">("");
  const [chegaram, setChegaram] = useState<number | null>(null);
  const { gravando, falha, setFalha, gravar } = useGravacao();
  useEffect(() => {
    onGravando(gravando);
    return () => onGravando(false);
  }, [gravando, onGravando]);

  const podeEditar = hasPermission(user, "reservations", "edit");
  const podeDesfazer = hasPermission(user, "reservations", "approve") && ficha.undoTo !== null;
  const eventoEmAberto = ficha.eventStatus !== null && ficha.eventStatus !== "PERDIDO";
  const podeEditarEvento = hasPermission(user, "reservation-events", "edit");
  const chegouODia = ficha.date <= hojeLocalIso();
  const permite = (status: FichaDaReserva["status"]) => ficha.nextStatuses.includes(status);
  const bloqueado = gravando || pendente;
  const pessoas = chegaram ?? ficha.expectedPeople;

  const abrir = (qual: Painel) => {
    setPainel(qual);
    setMotivo("");
    setPerda("");
    setFalha(null);
  };
  const executar = (acao: () => Promise<FichaDaReserva>) => gravar(acao, (nova) => {
    setPainel(null);
    setChegaram(null);
    onMudou(nova);
  }, () => {
    // A reserva pode estar em outra etapa: o painel aberto agiria sobre ela sem ninguém ter pedido.
    setPainel(null);
    setMotivo("");
    onDesatualizada();
  });
  const passar = (mudanca: MudancaDeStatus) => executar(() => mudarStatus(ficha.id, mudanca));
  const naoCompareceu = () => {
    if (window.confirm("Marcar que o cliente não compareceu?")) void passar({ status: "NO_SHOW" });
  };
  const cancelar = () => passar({ status: "CANCELADA", reason: motivo.trim(), ...(perda ? { lostReason: perda } : {}) });
  const desfazer = () => executar(() => desfazerStatus(ficha.id, { from: ficha.status, reason: motivo.trim() }));

  const anonimizada = ficha.customer.anonymized;
  const alteravel = podeEditar && !anonimizada;

  return (
    <section className="rs-secao rs-situacao" aria-labelledby="rs-situacao-titulo">
      <div className="rs-secao-topo">
        <h3 id="rs-situacao-titulo">Situação</h3>
        <StatusBadge tone={SITUACAO[ficha.status].tom}>{SITUACAO[ficha.status].rotulo}</StatusBadge>
      </div>
      {ficha.actualPeople !== null && <p className="rs-sub">Chegaram {textoDePessoas(ficha.actualPeople)}.</p>}
      {ficha.cancelReason && <p className="rs-sub">Motivo do cancelamento: {ficha.cancelReason}</p>}
      {anonimizada && <Alert tone="info">Os dados do cliente foram apagados: a reserva fica só para consulta.</Alert>}
      {!anonimizada && !podeEditar && <p className="rs-sub">Você pode ver a reserva, mas não alterar. Peça acesso ao administrador.</p>}

      {alteravel && permite("CHEGOU") && chegouODia && (
        <div className="rs-chegada">
          <Contador rotulo="Pessoas que chegaram" valor={pessoas} onChange={setChegaram} />
          <Button className="rs-chegou" leadingIcon={<Check size={20} aria-hidden="true" />} disabled={bloqueado || pessoas < 1}
            onClick={() => void executar(() => fazerCheckIn(ficha.id, { actualPeople: pessoas }))}>
            Chegou ({textoDePessoas(pessoas)})
          </Button>
        </div>
      )}
      {alteravel && permite("CHEGOU") && !chegouODia && <p className="rs-sub">“Chegou” e “Não compareceu” liberam no dia da reserva.</p>}

      <div className="rs-botoes">
        {alteravel && permite("CONFIRMADA") && <Button disabled={bloqueado} onClick={() => void passar({ status: "CONFIRMADA" })}>Confirmar</Button>}
        {alteravel && permite("CONCLUIDA") && <Button disabled={bloqueado} onClick={() => void passar({ status: "CONCLUIDA" })}>Concluir</Button>}
        {alteravel && permite("NO_SHOW") && chegouODia && <Button variant="secondary" disabled={bloqueado} onClick={naoCompareceu}>Não compareceu</Button>}
        {alteravel && permite("CANCELADA") && <Button variant="danger" disabled={bloqueado} aria-expanded={painel === "cancelar"} onClick={() => abrir("cancelar")}>Cancelar reserva</Button>}
        {!anonimizada && podeDesfazer && (
          <Button variant="secondary" disabled={bloqueado} aria-expanded={painel === "desfazer"} onClick={() => abrir("desfazer")}>
            Desfazer (voltar para {SITUACAO[ficha.undoTo!].rotulo})
          </Button>
        )}
      </div>
      {pendente && (alteravel || podeDesfazer) && <p className="rs-sub">Salve ou descarte as alterações antes de mudar a situação.</p>}

      {painel === "cancelar" && eventoEmAberto && !podeEditarEvento && (
        <div className="rs-edicao">
          <Alert tone="warning">Esta reserva tem um evento em aberto: só quem edita Eventos pode cancelá-la.</Alert>
          <Button variant="secondary" onClick={() => abrir(null)}>Voltar</Button>
        </div>
      )}
      {painel === "cancelar" && (!eventoEmAberto || podeEditarEvento) && (
        <div className="rs-edicao">
          <Textarea label="Motivo do cancelamento" rows={2} maxLength={MOTIVO_MAXIMO} value={motivo} onChange={(e) => setMotivo(e.target.value)} />
          {eventoEmAberto && (
            <Select label="Motivo da perda do evento" value={perda} onChange={(e) => setPerda(e.target.value as MotivoDePerda | "")}
              options={[{ value: "", label: "Escolha" }, ...MOTIVOS_DE_PERDA.map((m) => ({ value: m, label: ROTULO_DO_MOTIVO_DE_PERDA[m] }))]} />
          )}
          <div className="rs-botoes">
            <Button variant="danger" disabled={bloqueado || !motivo.trim() || (eventoEmAberto && !perda)} onClick={() => void cancelar()}>Confirmar cancelamento</Button>
            <Button variant="secondary" onClick={() => abrir(null)}>Voltar</Button>
          </div>
        </div>
      )}
      {painel === "desfazer" && (
        <div className="rs-edicao">
          <Textarea label="Motivo para desfazer" rows={2} maxLength={MOTIVO_MAXIMO} value={motivo} onChange={(e) => setMotivo(e.target.value)} />
          <div className="rs-botoes">
            <Button disabled={bloqueado || motivo.trim().length < MOTIVO_MINIMO} onClick={() => void desfazer()}>Confirmar volta</Button>
            <Button variant="secondary" onClick={() => abrir(null)}>Voltar</Button>
          </div>
        </div>
      )}
      {falha && <Alert tone="error" role="alert">{falha.mensagem}</Alert>}
    </section>
  );
}
