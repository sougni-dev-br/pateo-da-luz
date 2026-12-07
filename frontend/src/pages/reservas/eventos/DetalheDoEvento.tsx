// Reservas → um evento: etapa, orçamento, cardápio e extras, programação, parcelas e histórico.
import { useCallback, useState, type MouseEvent } from "react";
import { Link, useParams } from "react-router-dom";

import { getEvento, type FichaDoEvento } from "../../../api/reservationEvents";
import { useSession } from "../../../context/SessionContext";
import { Alert } from "../../../design-system";
import { useNavigationGuard } from "../../../lib/navigationGuard";
import { hasPermission } from "../../../lib/permissions";
import { useAvisoAoFechar } from "../avisoAoFechar";
import { FalhaDeCarga } from "../FalhaDeCarga";
import { ROTULO_DO_TURNO, diaPorExtenso } from "../formato";
import { useCarga } from "../useCarga";
import { CardapioEExtras } from "./CardapioEExtras";
import { DevolucaoDoEvento } from "./DevolucaoDoEvento";
import { AVISO_DE_DESCARTE, type ControleDaSecao, type Secao } from "./edicao";
import { EtapaComercial } from "./EtapaComercial";
import { HistoricoDoEvento } from "./HistoricoDoEvento";
import { OrcamentoDoEvento } from "./OrcamentoDoEvento";
import { Moldura, SemPermissao } from "./PaginaDeEventos";
import { ParcelasDoEvento } from "./ParcelasDoEvento";
import { ProgramacaoDoEvento } from "./ProgramacaoDoEvento";

export function DetalheDoEvento() {
  const { id = "" } = useParams();
  const { user } = useSession();
  if (!hasPermission(user, "reservation-events", "view")) return <SemPermissao titulo="Evento" />;
  return <Evento key={id} id={id} />;
}

const VOLTAR = "ds-button ds-button-secondary ds-button-md rs-link";

function Evento({ id }: { id: string }) {
  const carregar = useCallback((sinal: AbortSignal) => getEvento(id, sinal), [id]);
  const { dados: ficha, erro, carregando, recarregar, substituir } = useCarga(carregar);
  if (!ficha) {
    return (
      <Moldura titulo="Evento" ocupada={!erro} acoes={<Link className={VOLTAR} to="/reservas/eventos">Voltar aos eventos</Link>}>
        {erro ? <FalhaDeCarga mensagem={erro} onTentar={recarregar} /> : <p className="rs-sub">Carregando…</p>}
      </Moldura>
    );
  }
  return <Ficha ficha={ficha} erro={erro} relendo={carregando} onNova={substituir} onRecarregar={recarregar} />;
}

type FichaProps = { ficha: FichaDoEvento; erro: string | null; relendo: boolean; onNova: (f: FichaDoEvento) => void; onRecarregar: () => void };

/** Uma seção aberta por vez, com o aviso de descarte enquanto houver algo não salvo. */
function useSecoes(relendo: boolean, onNova: (f: FichaDoEvento) => void, onRecarregar: () => void) {
  const [aberta, setAberta] = useState<Secao | null>(null);
  const [pendente, setPendente] = useState(false);
  const [gravando, setGravando] = useState(false);
  const [aviso, setAviso] = useState<{ secao: Secao; texto: string } | null>(null);
  useNavigationGuard(pendente, AVISO_DE_DESCARTE);
  useAvisoAoFechar(pendente);
  const mudouPendencia = useCallback((sim: boolean) => setPendente(sim), []);
  const mudouGravacao = useCallback((sim: boolean) => setGravando(sim), []);
  const fechar = () => { setAberta(null); setPendente(false); };
  const controle = (secao: Secao): ControleDaSecao => ({
    aberta: aberta === secao,
    // Durante a releitura nada abre: o que se digitasse nasceria sobre a versão velha.
    bloqueada: gravando || relendo || (aberta !== null && aberta !== secao),
    outraAberta: aberta !== null && aberta !== secao,
    onAbrir: () => { setAviso(null); setAberta(secao); },
    onFechar: () => { if (aberta === secao) fechar(); },
    onPendente: mudouPendencia,
    onSalvou: (nova, texto) => { fechar(); setAviso({ secao, texto }); onNova(nova); },
    onRecarregar,
  });
  const avisoDe = (secao: Secao) => (aviso?.secao === secao ? aviso.texto : null);
  return { controle, avisoDe, pendente, mudouGravacao };
}

function Ficha({ ficha, erro, relendo, onNova, onRecarregar }: FichaProps) {
  const { user } = useSession();
  const { reservation: r, event: evento } = ficha;
  const { controle, avisoDe, pendente, mudouGravacao } = useSecoes(relendo, onNova, onRecarregar);
  const podeEditarEventos = hasPermission(user, "reservation-events", "edit") && !r.customer.anonymized;
  const podeEditar = podeEditarEventos && evento?.commercialStatus !== "PERDIDO";
  const editaValores = ficha.canSeeValues && hasPermission(user, "reservation-events-values", "edit");
  const aoSair = (e: MouseEvent) => {
    if (pendente && !window.confirm(AVISO_DE_DESCARTE)) e.preventDefault();
  };

  return (
    <Moldura
      sobre={`Eventos · ${r.code}`}
      titulo={r.customer.name}
      situacao={[diaPorExtenso(r.date), ROTULO_DO_TURNO[r.shift], r.arrivalTime, r.typeName, r.areaName, `${r.actualPeople ?? r.expectedPeople} pessoas`].filter(Boolean).join(" · ")}
      acoes={
        <>
          <Link className={VOLTAR} to="/reservas/eventos" onClick={aoSair}>Voltar aos eventos</Link>
          {hasPermission(user, "reservations", "view") && <Link className={VOLTAR} to={`/reservas/${encodeURIComponent(r.id)}`} onClick={aoSair}>Ver reserva</Link>}
        </>
      }
    >
      {erro && <FalhaDeCarga mensagem={erro} onTentar={onRecarregar} />}
      {r.customer.anonymized && <Alert tone="info">Os dados do cliente foram apagados: o evento fica só para consulta.</Alert>}
      {evento && <EtapaComercial ficha={ficha} podeEditar={podeEditarEventos} aviso={avisoDe("etapa")} controle={controle("etapa")} onGravando={mudouGravacao} />}
      <div className="rs-colunas ev-colunas">
        <div className="ev-coluna">
          <OrcamentoDoEvento ficha={ficha} podeEditar={podeEditar} editaValores={editaValores} aviso={avisoDe("orcamento")} controle={controle("orcamento")} />
          {evento && <ProgramacaoDoEvento ficha={ficha} podeEditar={podeEditar} aviso={avisoDe("programacao")} controle={controle("programacao")} />}
        </div>
        {evento && (
          <div className="ev-coluna">
            <CardapioEExtras ficha={ficha} podeEditar={podeEditar} editaValores={editaValores} aviso={avisoDe("itens")} controle={controle("itens")} />
            <ParcelasDoEvento ficha={ficha} controle={controle("parcelas")} onGravando={mudouGravacao} onGravou={onRecarregar} />
            {(r.status === "NO_SHOW" || evento.hasRefund) && (
              <DevolucaoDoEvento ficha={ficha} podeEditar={editaValores && !r.customer.anonymized} aviso={avisoDe("devolucao")} controle={controle("devolucao")} />
            )}
          </div>
        )}
      </div>
      {evento && <HistoricoDoEvento passagens={evento.history} />}
    </Moldura>
  );
}
