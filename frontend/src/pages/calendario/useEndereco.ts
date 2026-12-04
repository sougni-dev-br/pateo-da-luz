import { useCallback } from "react";
import { useLocation, useNavigate, useSearchParams } from "react-router-dom";

import { competenceOf, isValidCompetence } from "../dashboard/logic";
import type { AbaDoCadastro } from "./cadastros/Cadastros";
import { dataValida, gradeDoMes } from "./logica";

export const NOVA = "nova";
const ID = /^[A-Za-z0-9_-]{1,40}$/;

const diaAceito = (v: string | null) => (dataValida(v) && isValidCompetence(v.slice(0, 7)) ? v : null);

type Marca = { diaAberto?: boolean; notaAberta?: boolean; configAberta?: boolean } | null;

/** Mês, dia, anotação e configuração ficam na URL: dá para voltar, recarregar e mandar o link. */
export function useEndereco() {
  const [params, setParams] = useSearchParams();
  const navegar = useNavigate();
  const marca = useLocation().state as Marca;
  const data = diaAceito(params.get("data"));
  const mes = [params.get("mes")].find(isValidCompetence) ?? null;
  // A data manda quando o mês pedido não a mostra: senão o painel abriria um dia sem dados.
  const mesServe = mes !== null && (!data || (data >= gradeDoMes(mes).inicio && data <= gradeDoMes(mes).fim));
  const competencia = mesServe ? mes : data?.slice(0, 7) ?? mes ?? competenceOf(new Date());
  const pedida = params.get("anotacao");
  const anotacao = pedida && ID.test(pedida) ? pedida : null;
  const ocorrencia = anotacao ? diaAceito(params.get("ocorrencia")) ?? data : null;
  const aba = params.get("config");
  const config: AbaDoCadastro | null = aba === "categorias" || aba === "datas" ? aba : null;

  const base = (dia: string | null): Record<string, string> => ({ mes: competencia, ...(dia ? { data: dia } : {}) });
  const irPara = useCallback((novo: string) => {
    if (isValidCompetence(novo)) setParams({ mes: novo }, { replace: true });
  }, [setParams]);
  // Abrir um dia ou uma anotação cria uma entrada no histórico: o "voltar" do celular fecha o que abriu.
  const abrirDia = (dia: string) => setParams(base(dia), { state: { diaAberto: true } });
  const fecharDia = () => (marca?.diaAberto ? void navegar(-1) : irPara(competencia));
  const abrirAnotacao = (id: string, doDia?: string) =>
    setParams({ ...base(data), anotacao: id, ...(doDia ? { ocorrencia: doDia } : {}) }, { state: { notaAberta: true } });
  const fecharAnotacao = () => (marca?.notaAberta ? void navegar(-1) : setParams(base(data), { replace: true }));
  /** Troca o dia do painel aberto sem criar outra entrada: fechar continua levando ao mês. */
  const trocarDia = (dia: string) => setParams(base(dia), { replace: true, state: marca });
  // Entrar na configuração cria uma entrada; trocar de aba não.
  const trocarAba = (nova: AbaDoCadastro) =>
    setParams({ mes: competencia, config: nova }, config ? { replace: true, state: marca } : { state: { configAberta: true } });
  const fecharConfiguracao = () => (marca?.configAberta ? void navegar(-1) : irPara(competencia));
  return { competencia, data, anotacao, ocorrencia, config, irPara, abrirDia, fecharDia, trocarDia, abrirAnotacao, fecharAnotacao, trocarAba, fecharConfiguracao };
}
