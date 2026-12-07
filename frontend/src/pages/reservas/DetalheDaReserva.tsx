// Reservas → detalhe: dados, situação e chegada, consumo, edição e histórico.
import { useCallback, useState, type MouseEvent, type ReactNode } from "react";
import { Link, useParams } from "react-router-dom";

import { getOpcoesDeReserva, getReserva, type FichaDaReserva } from "../../api/reservations";
import { useSession } from "../../context/SessionContext";
import { Alert } from "../../design-system";
import { useNavigationGuard } from "../../lib/navigationGuard";
import { hasPermission } from "../../lib/permissions";
import { AcoesDaReserva } from "./AcoesDaReserva";
import { useAvisoAoFechar } from "./avisoAoFechar";
import { Cabecalho } from "./Cabecalho";
import { ConsumoDaReserva } from "./ConsumoDaReserva";
import { DadosDaReserva } from "./DadosDaReserva";
import { EditarReserva } from "./EditarReserva";
import { FalhaDeCarga } from "./FalhaDeCarga";
import { ROTULO_DO_TURNO, diaPorExtenso } from "./formato";
import { HistoricoDaReserva } from "./HistoricoDaReserva";
import { useCarga } from "./useCarga";
import "./reservas.css";
import "./detalhe.css";

const AVISO_DE_DESCARTE = "Há alterações não salvas nesta reserva. Sair e perder?";

export function DetalheDaReserva() {
  const { id = "" } = useParams();
  const { user } = useSession();
  if (!hasPermission(user, "reservations", "view")) {
    return (
      <Pagina titulo="Reserva">
        <Alert tone="warning">Você não tem permissão para ver reservas. Peça acesso ao administrador.</Alert>
      </Pagina>
    );
  }
  return <Reserva key={id} id={id} />;
}

type PaginaProps = { sobre?: string; titulo: string; situacao?: string; voltar?: ReactNode; ocupada?: boolean; children: ReactNode };

function Pagina({ sobre = "Reservas", titulo, situacao = "", voltar, ocupada, children }: PaginaProps) {
  return (
    <div className="rs-pagina">
      <Cabecalho sobre={sobre} titulo={titulo} situacao={situacao}>{voltar}</Cabecalho>
      <section className="panel rs-tela rs-detalhe" aria-busy={ocupada}>{children}</section>
    </div>
  );
}

function Reserva({ id }: { id: string }) {
  const { user } = useSession();
  const podeEditar = hasPermission(user, "reservations", "edit");
  const carregar = useCallback((sinal: AbortSignal) => getReserva(id, sinal), [id]);
  const { dados: ficha, erro, recarregar, substituir } = useCarga(carregar);

  if (!ficha) {
    return (
      <Pagina titulo="Reserva" ocupada={!erro}>
        {erro ? <FalhaDeCarga mensagem={erro} onTentar={recarregar} /> : <p className="rs-sub">Carregando…</p>}
      </Pagina>
    );
  }
  return <Ficha ficha={ficha} erro={erro} podeEditar={podeEditar && !ficha.customer.anonymized} onNova={substituir} onRecarregar={recarregar} />;
}

type FichaProps = { ficha: FichaDaReserva; erro: string | null; podeEditar: boolean; onNova: (f: FichaDaReserva) => void; onRecarregar: () => void };

function Ficha({ ficha, erro, podeEditar, onNova, onRecarregar }: FichaProps) {
  const carregarOpcoes = useCallback(() => (podeEditar ? getOpcoesDeReserva() : Promise.resolve(null)), [podeEditar]);
  const opcoes = useCarga(carregarOpcoes);
  const [editando, setEditando] = useState(false);
  const [consumoPendente, setConsumoPendente] = useState(false);
  const [edicaoPendente, setEdicaoPendente] = useState(false);
  const [mudandoSituacao, setMudandoSituacao] = useState(false);
  const [aviso, setAviso] = useState<{ onde: "dados" | "consumo"; texto: string } | null>(null);
  const pendente = consumoPendente || edicaoPendente;
  useNavigationGuard(pendente, AVISO_DE_DESCARTE);
  useAvisoAoFechar(pendente);

  const mudouConsumo = useCallback((sim: boolean) => {
    setConsumoPendente(sim);
    if (sim) setAviso(null);
  }, []);
  const gravada = (nova: FichaDaReserva, novoAviso: typeof aviso = null) => {
    setAviso(novoAviso);
    onNova(nova);
  };
  const aoVoltar = (e: MouseEvent) => {
    if (pendente && !window.confirm(AVISO_DE_DESCARTE)) e.preventDefault();
  };

  return (
    <Pagina
      sobre={`Reservas · ${ficha.code}`}
      titulo={ficha.customer.name}
      situacao={[diaPorExtenso(ficha.date), ROTULO_DO_TURNO[ficha.shift], ficha.arrivalTime].filter(Boolean).join(" · ")}
      voltar={<Link className="ds-button ds-button-secondary ds-button-md rs-link" to={`/reservas/agenda?data=${ficha.date}`} onClick={aoVoltar}>Voltar à agenda</Link>}
    >
      {erro && <FalhaDeCarga mensagem={erro} onTentar={onRecarregar} />}
      {opcoes.erro && <FalhaDeCarga mensagem={opcoes.erro} onTentar={opcoes.recarregar} />}
      {editando && opcoes.dados ? (
        <EditarReserva key={ficha.updatedAt} ficha={ficha} opcoes={opcoes.dados} onPendente={setEdicaoPendente} onRecarregar={onRecarregar}
          onFechar={() => setEditando(false)}
          onSalvou={(nova) => { setEditando(false); gravada(nova, { onde: "dados", texto: "Reserva atualizada." }); }} />
      ) : (
        <>
          <AcoesDaReserva ficha={ficha} pendente={pendente} onMudou={gravada} onDesatualizada={onRecarregar} onGravando={setMudandoSituacao} />
          <div className="rs-colunas">
            <DadosDaReserva ficha={ficha} aviso={aviso?.onde === "dados" ? aviso.texto : null} podeEditar={podeEditar && Boolean(opcoes.dados)}
              bloqueado={consumoPendente || mudandoSituacao} onEditar={() => { setAviso(null); setEditando(true); }} />
            <ConsumoDaReserva ficha={ficha} podeEditar={podeEditar} formas={opcoes.dados?.paymentMethods ?? null}
              aviso={aviso?.onde === "consumo" ? aviso.texto : null} travado={mudandoSituacao} onPendente={mudouConsumo} onRecarregar={onRecarregar}
              onSalvou={(nova) => gravada(nova, { onde: "consumo", texto: "Consumo salvo." })} />
          </div>
          <HistoricoDaReserva passagens={ficha.history} />
        </>
      )}
    </Pagina>
  );
}
