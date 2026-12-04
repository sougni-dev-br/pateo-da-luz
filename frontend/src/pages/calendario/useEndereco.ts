import { useCallback } from "react";
import { useLocation, useNavigate, useSearchParams } from "react-router-dom";

import { dataLocalIso } from "../../lib/datas";
import { competenceOf, isValidCompetence } from "../dashboard/logic";
import type { AbaDoCadastro } from "./cadastros/Cadastros";
import { dataValida, gradeDoMes } from "./logica";
import { semanaDe, vistaValida, type Vista } from "./visoes";

export const NOVA = "nova";
const ID = /^[A-Za-z0-9_-]{1,40}$/;

const diaAceito = (v: string | null) => (dataValida(v) && isValidCompetence(v.slice(0, 7)) ? v : null);

type Marca = { diaAberto?: boolean; notaAberta?: boolean; configAberta?: boolean } | null;

/** Dia de referência quando o endereço não diz: hoje, ou o primeiro dia do mês pedido. */
const referenciaDo = (mes: string | null) => {
  const hoje = dataLocalIso(new Date());
  return mes && !hoje.startsWith(mes) ? `${mes}-01` : hoje;
};

const porData = (vista: Vista) => vista === "semana" || vista === "dia";

/** Qual período o endereço mostra. Uma data (de link ou de painel aberto) precisa estar dentro dele. */
function periodoPedido(vista: Vista, mes: string | null, data: string | null, ref: string | null) {
  if (porData(vista)) {
    const serve = ref !== null && (!data || (vista === "semana" && semanaDe(ref).includes(data)));
    const referencia = serve ? ref : data ?? referenciaDo(mes);
    return { competencia: referencia.slice(0, 7), referencia };
  }
  const grade = mes && vista === "mes" ? gradeDoMes(mes) : null;
  // A data manda quando o mês pedido não a mostra: senão o painel abriria um dia sem dados.
  const mesServe = mes !== null && (!data || (grade ? data >= grade.inicio && data <= grade.fim : data.startsWith(mes)));
  const competencia = mesServe ? mes : data?.slice(0, 7) ?? mes ?? competenceOf(new Date());
  return { competencia, referencia: data ?? referenciaDo(competencia) };
}

/** Visão, período, dia, anotação e configuração ficam na URL: dá para voltar, recarregar e mandar o link. */
export function useEndereco(preferida: Vista) {
  const [params, setParams] = useSearchParams();
  const navegar = useNavigate();
  const marca = useLocation().state as Marca;
  const dataPedida = diaAceito(params.get("data"));
  const mes = [params.get("mes")].find(isValidCompetence) ?? null;
  const vistaPedida = params.get("vista");
  const vista = vistaValida(vistaPedida) ? vistaPedida : preferida;
  const ref = diaAceito(params.get("ref"));
  const { competencia, referencia } = periodoPedido(vista, mes, dataPedida, ref);
  // Na visão do Dia a data é a própria tela: não há painel por cima dela.
  const data = vista === "dia" ? null : dataPedida;
  const pedida = params.get("anotacao");
  const anotacao = pedida && ID.test(pedida) ? pedida : null;
  const ocorrencia = anotacao ? diaAceito(params.get("ocorrencia")) ?? dataPedida : null;
  const aba = params.get("config");
  const config: AbaDoCadastro | null = aba === "categorias" || aba === "datas" ? aba : null;

  // No Mês e na Agenda o "ref" fica guardado: voltar à Semana ou ao Dia devolve o que se via.
  const guardada = (doMes: string) => (ref?.startsWith(doMes) ? ref : null);
  const daVista = (qual: Vista, mesDela: string, dia: string): Record<string, string> => ({
    mes: mesDela,
    ...(qual !== "mes" || vistaPedida ? { vista: qual } : {}),
    ...(porData(qual) ? { ref: dia } : guardada(mesDela) ? { ref: guardada(mesDela)! } : {}),
  });
  const base = (dia: string | null): Record<string, string> => ({ ...daVista(vista, competencia, referencia), ...(dia ? { data: dia } : {}) });
  const irPara = useCallback((novo: string) => {
    if (isValidCompetence(novo)) setParams({ mes: novo, ...(vistaPedida || vista !== "mes" ? { vista } : {}) }, { replace: true });
  }, [setParams, vista, vistaPedida]);
  /** Leva a Semana ou o Dia até a data. */
  const irParaData = (dia: string) => setParams(daVista(vista, dia.slice(0, 7), dia), { replace: true });
  const trocarVista = (nova: Vista) => {
    const mesDaNova = porData(vista) ? referencia.slice(0, 7) : competencia;
    const visto = porData(vista) ? referencia : dataPedida ?? guardada(mesDaNova);
    const dia = visto ?? (porData(nova) ? referencia : null);
    setParams({ mes: mesDaNova, vista: nova, ...(dia ? { ref: dia } : {}) }, { replace: true });
  };
  // Abrir um dia ou uma anotação cria uma entrada no histórico: o "voltar" do celular fecha o que abriu.
  const abrirDia = (dia: string) => setParams(base(dia), { state: { diaAberto: true } });
  const fecharDia = () => (marca?.diaAberto ? void navegar(-1) : setParams(base(null), { replace: true }));
  const abrirAnotacao = (id: string, doDia?: string) =>
    setParams({ ...base(data), anotacao: id, ...(doDia ? { ocorrencia: doDia } : {}) }, { state: { notaAberta: true } });
  const fecharAnotacao = () => (marca?.notaAberta ? void navegar(-1) : setParams(base(data), { replace: true }));
  /** Troca o dia do painel aberto sem criar outra entrada: fechar continua levando ao mês. */
  const trocarDia = (dia: string) => setParams(base(dia), { replace: true, state: marca });
  // Entrar na configuração cria uma entrada; trocar de aba não.
  const trocarAba = (nova: AbaDoCadastro) =>
    setParams({ ...base(null), config: nova }, config ? { replace: true, state: marca } : { state: { configAberta: true } });
  const fecharConfiguracao = () => (marca?.configAberta ? void navegar(-1) : setParams(base(null), { replace: true }));
  return { vista, competencia, referencia, data, anotacao, ocorrencia, config, irPara, irParaData, trocarVista, abrirDia, fecharDia, trocarDia, abrirAnotacao, fecharAnotacao, trocarAba, fecharConfiguracao };
}
