// Reservas → Agenda: dia, semana e mês, com a lotação de cada turno. A visão, a data e os filtros
// ficam no endereço (?visao=semana&data=2026-12-04); indicadores e configurações são abas (?aba=).
import { Plus } from "lucide-react";
import { useCallback } from "react";
import { Link, useLocation, useSearchParams } from "react-router-dom";

import { getAgendaDeReservas, getOpcoesDeReserva, type Agenda, type ConfiguracaoDeReservas } from "../../api/reservations";
import { useSession } from "../../context/SessionContext";
import { Alert, Tabs, abaDoPainel, idDoPainel } from "../../design-system";
import { hojeLocalIso } from "../../lib/datas";
import { hasPermission } from "../../lib/permissions";
import { Cabecalho } from "./Cabecalho";
import { CabecalhoDaAgenda } from "./CabecalhoDaAgenda";
import { ConfiguracoesReservas } from "./ConfiguracoesReservas";
import { FalhaDeCarga } from "./FalhaDeCarga";
import { FiltrosDaAgenda } from "./FiltrosDaAgenda";
import { diasDoPeriodo, enderecoDaAgenda, lerFiltros, periodoDaVisao, type FiltrosDaTela } from "./formato";
import { Indicadores } from "./indicadores/Indicadores";
import { useCarga } from "./useCarga";
import { VisaoDia } from "./VisaoDia";
import { VisaoMes } from "./VisaoMes";
import { VisaoSemana } from "./VisaoSemana";
import "./reservas.css";

const ABAS = [{ value: "agenda", label: "Agenda" }, { value: "indicadores", label: "Indicadores" }];
const ABA_DE_CONFIG = { value: "config", label: "Configurações" };

/** Cabeçalho e rótulo do painel das abas que não são a agenda. */
const OUTRAS_ABAS = {
  indicadores: { titulo: "Indicadores", situacao: "Comparecimento, consumo e eventos do período", painel: "Indicadores de reservas" },
  config: { titulo: "Configurações", situacao: "Turnos, capacidades, tipos, ambientes e origens", painel: "Configurações das reservas" },
};

const abaPedida = (pedida: string | null, podeAdministrar: boolean) => {
  if (pedida === "indicadores") return "indicadores";
  return pedida === "config" && podeAdministrar ? "config" : "agenda";
};

/** Opções e agenda do período. Na aba de configurações nada é lido; ao voltar, lê tudo de novo. */
function useDadosDaAgenda(filtros: FiltrosDaTela, ativa: boolean) {
  const { visao, data, turno, tipo, status } = filtros;
  const { from, to } = periodoDaVisao(visao, data);
  const lerOpcoes = useCallback(() => (ativa ? getOpcoesDeReserva() : Promise.resolve(null)), [ativa]);
  const lerAgenda = useCallback(
    (signal: AbortSignal) => (ativa
      ? getAgendaDeReservas({ from, to, ...(turno ? { shift: turno } : {}), ...(tipo ? { typeId: tipo } : {}), ...(status ? { status } : {}) }, signal)
      : Promise.resolve(null)),
    [ativa, from, to, turno, tipo, status],
  );
  return { opcoes: useCarga(lerOpcoes), agenda: useCarga(lerAgenda), dias: diasDoPeriodo({ from, to }) };
}

export function AgendaReservas() {
  const { user } = useSession();
  const [params, setParams] = useSearchParams();
  const { state } = useLocation();
  const aviso = state as { salva?: string; cliente?: string } | null;
  const hoje = hojeLocalIso();
  const filtros = lerFiltros(params, hoje);
  const podeCriar = hasPermission(user, "reservations", "create");
  const podeAdministrar = hasPermission(user, "reservations", "admin");
  const aba = abaPedida(params.get("aba"), podeAdministrar);
  const outra = aba === "agenda" ? null : OUTRAS_ABAS[aba];
  const { opcoes, agenda, dias } = useDadosDaAgenda(filtros, aba === "agenda");

  // O período dos indicadores segue no endereço enquanto se usa a agenda.
  const endereco = (novos: FiltrosDaTela) => ({
    ...enderecoDaAgenda(novos), ...Object.fromEntries([...params].filter(([chave]) => chave === "de" || chave === "ate")),
  });
  const mudar = (parte: Partial<FiltrosDaTela>) => setParams(endereco({ ...filtros, ...parte }), { replace: true });
  const abrirDia = (data: string) => setParams(endereco({ ...filtros, visao: "dia", data }));
  const trocarAba = (valor: string) => setParams({ ...endereco(filtros), ...(valor === "agenda" ? {} : { aba: valor }) }, { replace: true });
  const atualizar = () => { opcoes.recarregar(); agenda.recarregar(); };
  // Na semana e no mês a data do endereço é só uma referência (pode ser dia 1º ou um dia que já passou).
  const doCadastro = new URLSearchParams({
    ...(filtros.visao === "dia" ? { data: filtros.data } : {}), ...(filtros.turno ? { turno: filtros.turno } : {}),
  }).toString();

  return (
    <div className="rs-pagina">
      {outra ? (
        <Cabecalho sobre="Reservas · agenda" titulo={outra.titulo} situacao={outra.situacao} />
      ) : (
        <CabecalhoDaAgenda filtros={filtros} hoje={hoje} carregando={opcoes.carregando || agenda.carregando} lidoEm={agenda.lidoEm}
          onMudar={mudar} onAtualizar={atualizar}
          acoes={podeCriar && (
            <Link className="ds-button ds-button-primary ds-button-md rs-link rs-nova" to={`/reservas/nova${doCadastro ? `?${doCadastro}` : ""}`}>
              <Plus size={18} aria-hidden="true" />Nova reserva
            </Link>
          )} />
      )}
      <Tabs tabs={podeAdministrar ? [...ABAS, ABA_DE_CONFIG] : ABAS} value={aba} onChange={trocarAba} idBase="rs" aria-label="Partes da agenda" />
      <section className="panel rs-tela" id={idDoPainel("rs")} role="tabpanel" aria-labelledby={abaDoPainel("rs", aba)} aria-label={outra?.painel ?? "Agenda de reservas"}>
        {aba === "config" ? <ConfiguracoesReservas />
          : aba === "indicadores" ? <Indicadores />
          : (
            <>
              {aviso?.salva && <Alert tone="success">Reserva {aviso.salva} salva{aviso.cliente ? ` para ${aviso.cliente}` : ""}.</Alert>}
              <FiltrosDaAgenda filtros={filtros} tipos={opcoes.dados?.types ?? []} onMudar={mudar} />
              <Periodo filtros={filtros} hoje={hoje} dias={dias} agenda={agenda.dados} opcoes={opcoes.dados}
                erro={agenda.erro ?? opcoes.erro} onTentar={atualizar} onAbrirDia={abrirDia} />
            </>
          )}
      </section>
    </div>
  );
}

type PropsDoPeriodo = {
  filtros: FiltrosDaTela; hoje: string; dias: string[]; agenda: Agenda | null; opcoes: ConfiguracaoDeReservas | null;
  erro: string | null; onTentar: () => void; onAbrirDia: (dia: string) => void;
};

function Periodo({ filtros, hoje, dias, agenda, opcoes, erro, onTentar, onAbrirDia }: PropsDoPeriodo) {
  const { visao, turno, tipo, status } = filtros;
  return (
    <>
      {erro && <FalhaDeCarga mensagem={erro} onTentar={onTentar} />}
      {!erro && (!agenda || !opcoes) && <p className="rs-sub" role="status">Carregando…</p>}
      {agenda && opcoes && (
        visao === "dia"
          ? <VisaoDia agenda={agenda} turnos={opcoes.shifts} turnoFiltrado={turno} filtrada={Boolean(tipo || status)} />
          : visao === "semana"
            ? <VisaoSemana dias={dias} hoje={hoje} agenda={agenda} turnos={opcoes.shifts} turnoFiltrado={turno} onAbrirDia={onAbrirDia} />
            : <VisaoMes dias={dias} hoje={hoje} agenda={agenda} filtros={{ status, turno }} onAbrirDia={onAbrirDia} />
      )}
    </>
  );
}
