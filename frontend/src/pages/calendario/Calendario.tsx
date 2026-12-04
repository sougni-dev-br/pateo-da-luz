import { useCallback, useEffect, useState } from "react";
import { useLocation, useNavigate, useSearchParams } from "react-router-dom";

import { getCalendar, type CalendarLayer, type CalendarView } from "../../api/client";
import { MonthHeader } from "../../components/MonthHeader";
import { useSession } from "../../context/SessionContext";
import { Alert, Button } from "../../design-system";
import { competenceOf, isValidCompetence, shiftCompetence } from "../dashboard/logic";
import "./calendario.css";
import { Camadas } from "./Camadas";
import { GradeDoMes } from "./GradeDoMes";
import { dataValida, gradeDoMes, gravarEscondidas, lerEscondidas } from "./logica";
import { PainelDoDia } from "./PainelDoDia";

type Carga = { competencia: string; visao: CalendarView; em: Date };

/** Mês e dia ficam na URL: dá para voltar, recarregar e mandar o link. */
function useEndereco() {
  const [params, setParams] = useSearchParams();
  const navegar = useNavigate();
  const abertoAqui = (useLocation().state as { diaAberto?: boolean } | null)?.diaAberto === true;
  const pedido = params.get("data");
  const data = dataValida(pedido) && isValidCompetence(pedido.slice(0, 7)) ? pedido : null;
  const mes = [params.get("mes")].find(isValidCompetence) ?? null;
  // A data manda quando o mês pedido não a mostra: senão o painel abriria um dia sem dados.
  const mesServe = mes !== null && (!data || (data >= gradeDoMes(mes).inicio && data <= gradeDoMes(mes).fim));
  const competencia = mesServe ? mes : data?.slice(0, 7) ?? mes ?? competenceOf(new Date());

  const irPara = useCallback((novo: string) => {
    if (isValidCompetence(novo)) setParams({ mes: novo }, { replace: true });
  }, [setParams]);
  // Abrir um dia cria uma entrada no histórico: o "voltar" do celular fecha o painel.
  const abrirDia = (dia: string) => setParams({ mes: competencia, data: dia }, { state: { diaAberto: true } });
  const fecharDia = () => (abertoAqui ? void navegar(-1) : irPara(competencia));
  return { competencia, data, irPara, abrirDia, fecharDia };
}

function useMes(competencia: string) {
  const [carga, setCarga] = useState<Carga | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [carregando, setCarregando] = useState(true);
  const [versao, setVersao] = useState(0);

  useEffect(() => {
    // Trocar de mês depressa cancela o pedido anterior: só a resposta do mês atual vale.
    const pedido = new AbortController();
    const { inicio, fim } = gradeDoMes(competencia);
    setCarregando(true);
    setErro(null);
    getCalendar(inicio, fim, pedido.signal)
      .then((visao) => { if (!pedido.signal.aborted) { setCarga({ competencia, visao, em: new Date() }); setCarregando(false); } })
      .catch((falha) => {
        if (pedido.signal.aborted) return;
        setErro(falha instanceof Error ? falha.message : "Não foi possível carregar o calendário.");
        setCarregando(false);
      });
    return () => pedido.abort();
  }, [competencia, versao]);

  const recarregar = useCallback(() => setVersao((v) => v + 1), []);
  // Nunca mostrar os dados de um mês sob o título de outro.
  return { carga: carga?.competencia === competencia ? carga : null, erro, carregando, recarregar };
}

export function Calendario() {
  const { user } = useSession();
  const usuario = user?.id ?? "anonimo";
  const { competencia, data, irPara, abrirDia, fecharDia } = useEndereco();
  const { carga, erro, carregando, recarregar } = useMes(competencia);
  const [escondidas, setEscondidas] = useState(() => lerEscondidas(usuario));

  const alternar = (camada: CalendarLayer) => {
    const novas = escondidas.includes(camada) ? escondidas.filter((c) => c !== camada) : [...escondidas, camada];
    setEscondidas(novas);
    gravarEscondidas(usuario, novas);
  };

  return (
    <div className="cal-pagina">
      <MonthHeader eyebrow="Visão geral · Calendário" competence={competencia} loading={carregando} updatedAt={carga?.em ?? null}
        onChange={irPara} onStep={(passo) => irPara(shiftCompetence(competencia, passo))} onToday={() => irPara(competenceOf(new Date()))} onRefresh={recarregar} />
      {erro && <Alert tone="error" role="alert">{erro} <Button variant="secondary" size="sm" onClick={recarregar}>Tentar de novo</Button></Alert>}
      {carga ? (
        <>
          <Camadas fontes={carga.visao.fontes} escondidas={escondidas} aoAlternar={alternar} aoRecarregar={recarregar} />
          <GradeDoMes competencia={competencia} visao={carga.visao} escondidas={escondidas} aoAbrir={abrirDia} />
        </>
      ) : !erro && <p className="cal-carregando" role="status">Carregando o calendário…</p>}
      <PainelDoDia data={data} visao={carga?.visao ?? null} escondidas={escondidas} aoFechar={fecharDia} />
    </div>
  );
}
