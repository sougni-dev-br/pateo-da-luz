// Reservas → Eventos: o que pede atenção, o funil comercial e a lista.
import { useCallback, useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";

import { getEventos, getResponsaveis, type ListaDeEventos } from "../../../api/reservationEvents";
import type { EtapaDoEvento } from "../../../api/reservations";
import { useSession } from "../../../context/SessionContext";
import { Select, TextField } from "../../../design-system";
import { hasPermission } from "../../../lib/permissions";
import { FalhaDeCarga } from "../FalhaDeCarga";
import { diaValido } from "../formato";
import { useCarga } from "../useCarga";
import { AtencaoDeEventos } from "./AtencaoDeEventos";
import { FunilComercial } from "./FunilComercial";
import { lerEtapa } from "./formato";
import { ListaDeEventosDaTela, SemOrcamento } from "./ListaDeEventos";
import { Moldura, SemPermissao } from "./PaginaDeEventos";

export function Eventos() {
  const { user } = useSession();
  if (!hasPermission(user, "reservation-events", "view")) return <SemPermissao titulo="Eventos" />;
  return <Funil />;
}

type Filtros = { etapa: EtapaDoEvento | ""; responsavel: string; de: string; ate: string };

const lerFiltros = (params: URLSearchParams): Filtros => {
  const dia = (chave: string) => { const v = params.get(chave) ?? ""; return diaValido(v) ? v : ""; };
  return { etapa: lerEtapa(params.get("etapa")), responsavel: (params.get("responsavel") ?? "").slice(0, 40), de: dia("de"), ate: dia("ate") };
};

function Funil() {
  const [params, setParams] = useSearchParams();
  const filtros = lerFiltros(params);
  const { de, ate, responsavel } = filtros;
  // A etapa filtra na tela: o funil precisa continuar contando todas.
  const buscar = useCallback(
    (sinal: AbortSignal) => getEventos({ from: de || undefined, to: ate || undefined, responsibleUserId: responsavel || undefined }, sinal),
    [de, ate, responsavel],
  );
  const lista = useCarga(buscar);
  const responsaveis = useCarga(getResponsaveis);
  const mudar = (parte: Partial<Filtros>) => {
    const novos = Object.entries({ ...filtros, ...parte }).filter(([, valor]) => valor !== "");
    setParams(Object.fromEntries(novos), { replace: true });
  };

  const opcoes = (responsaveis.dados?.items ?? []).map((r) => ({ value: r.id, label: r.name }));
  if (responsavel && !opcoes.some((o) => o.value === responsavel)) opcoes.push({ value: responsavel, label: "Responsável selecionado" });

  return (
    <Moldura titulo="Eventos" situacao={contagem(lista.dados)} ocupada={lista.carregando && !lista.erro}>
      <AtencaoDeEventos />
      <div className="ev-filtros">
        <CampoDeDia rotulo="De" valor={de} onMudar={(dia) => mudar({ de: dia })} />
        <CampoDeDia rotulo="Até" valor={ate} onMudar={(dia) => mudar({ ate: dia })} />
        <Select label="Responsável" value={responsavel} onChange={(e) => mudar({ responsavel: e.target.value })}
          options={[{ value: "", label: "Todos" }, ...opcoes]} />
      </div>
      {!de && <p className="rs-sub">{ate ? "Sem data inicial, entram os eventos dos 90 dias anteriores." : "Sem período escolhido, aparecem os eventos dos últimos 90 dias em diante."}</p>}
      {responsaveis.erro && <FalhaDeCarga mensagem={responsaveis.erro} onTentar={responsaveis.recarregar} />}
      {lista.erro && <FalhaDeCarga mensagem={lista.erro} onTentar={lista.recarregar} />}
      {!lista.dados && !lista.erro && <p className="rs-sub">Carregando…</p>}
      {lista.dados && <Conteudo dados={lista.dados} etapa={filtros.etapa} porResponsavel={responsavel !== ""} onEtapa={(etapa) => mudar({ etapa })} />}
    </Moldura>
  );
}

/** O navegador emite anos incompletos (0002) enquanto se digita: ficam no campo, sem ir para a consulta. */
function CampoDeDia({ rotulo, valor, onMudar }: { rotulo: string; valor: string; onMudar: (dia: string) => void }) {
  const [texto, setTexto] = useState(valor);
  useEffect(() => setTexto(valor), [valor]);
  const mudar = (dia: string) => {
    setTexto(dia);
    if (dia === "" || diaValido(dia)) onMudar(dia);
  };
  return <TextField label={rotulo} type="date" value={texto} onChange={(e) => mudar(e.target.value)} />;
}

const contagem = (dados: ListaDeEventos | null) => {
  if (!dados) return "";
  const n = dados.items.length;
  return `${n} ${n === 1 ? "evento" : "eventos"} no período`;
};

type ConteudoProps = { dados: ListaDeEventos; etapa: EtapaDoEvento | ""; porResponsavel: boolean; onEtapa: (etapa: EtapaDoEvento | "") => void };

function Conteudo({ dados, etapa, porResponsavel, onEtapa }: ConteudoProps) {
  const visiveis = etapa ? dados.items.filter((e) => e.commercialStatus === etapa) : dados.items;
  return (
    <>
      <FunilComercial eventos={dados.items} comValores={dados.canSeeValues} etapa={etapa} onEtapa={onEtapa} />
      {!dados.canSeeValues && <p className="rs-sub">Valores ocultos: sem permissão para ver os valores de eventos.</p>}
      {dados.truncated && <p className="rs-aviso">Há mais eventos do que a tela mostra: reduza o período.</p>}
      {!etapa && !porResponsavel && dados.withoutProposal.length > 0 && <SemOrcamento reservas={dados.withoutProposal} />}
      {visiveis.length === 0
        ? <p className="rs-vazio">{etapa ? "Nenhum evento nesta etapa." : "Nenhum evento no período."}</p>
        : <ListaDeEventosDaTela eventos={visiveis} comValores={dados.canSeeValues} />}
    </>
  );
}
