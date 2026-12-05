import { MonitorPlay, Plus, Settings, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";

import type { CalendarLayer, CalendarNoteInput } from "../../api/client";
import { MonthHeader } from "../../components/MonthHeader";
import { useSession } from "../../context/SessionContext";
import { abaDoPainel, Alert, Button, idDoPainel, IconButton, Tabs, TextField } from "../../design-system";
import { dataLocalIso } from "../../lib/datas";
import { hasPermission } from "../../lib/permissions";
import { competenceOf, isValidCompetence, shiftCompetence } from "../dashboard/logic";
import { useDialogoAcessivel } from "../planejamento/useDialogoAcessivel";
import { useEstreito } from "../planejamento/useEstreito";
import { Agenda } from "./Agenda";
import { DialogoDaAnotacao } from "./anotacoes/DialogoDaAnotacao";
import { Atencao } from "./Atencao";
import { Busca } from "./Busca";
import { CabecalhoDePeriodo } from "./CabecalhoDePeriodo";
import { abasPermitidas, Cadastros, type AbaDoCadastro } from "./cadastros/Cadastros";
import "./calendario.css";
import { Camadas } from "./Camadas";
import { ConteudoDoDia } from "./ConteudoDoDia";
import { GradeDoMes } from "./GradeDoMes";
import { foraDaGrade, gravarEscondidas, lerEscondidas, resumoDoDia, saiuDoDia } from "./logica";
import { PainelDoDia } from "./PainelDoDia";
import { Semana } from "./Semana";
import { NOVA, useEndereco } from "./useEndereco";
import { usePeriodo } from "./usePeriodo";
import { useRetidoAoVoltar } from "./useRetidoAoVoltar";
import { gravarVista, lerVista, periodoDa, VISTAS, type Vista } from "./visoes";

const ABAS = "cal-vista";

export function Calendario() {
  const { user } = useSession();
  const usuario = user?.id ?? "anonimo";
  const pode = {
    criar: hasPermission(user, "calendar", "create"), editar: hasPermission(user, "calendar", "edit"),
    excluir: hasPermission(user, "calendar", "delete"), verLousa: hasPermission(user, "calendar-board", "view"),
    cadastros: abasPermitidas(hasPermission(user, "calendar", "admin"), hasPermission(user, "calendar-board", "admin")),
  };
  const estreito = useEstreito();
  // No celular a Agenda é a visão de partida; a escolha da pessoa vale mais. Vale a largura da entrada:
  // girar o aparelho não pode trocar a visão (e desmontar um formulário pela metade).
  const [naEntrada] = useState(estreito);
  const endereco = useEndereco(lerVista(usuario) ?? (naEntrada ? "agenda" : "mes"));
  const { config } = endereco;
  const cadastro = useRetidoAoVoltar<AbaDoCadastro>(config);
  const aba = cadastro.valor;

  if (aba && pode.cadastros.includes(aba)) {
    const saida = { voltou: cadastro.voltou, continuar: () => endereco.trocarAba(aba), concluirVolta: endereco.fecharConfiguracao, aoMudarAPerder: cadastro.setAPerder };
    return <Cadastros aba={aba} permitidas={pode.cadastros} saida={saida} aoTrocar={endereco.trocarAba} aoVoltar={endereco.fecharConfiguracao} />;
  }
  return <Tela usuario={usuario} pode={pode} endereco={endereco} />;
}

type PropsDaTela = {
  usuario: string;
  pode: { criar: boolean; editar: boolean; excluir: boolean; verLousa: boolean; cadastros: AbaDoCadastro[] };
  endereco: ReturnType<typeof useEndereco>;
};

function Tela({ usuario, pode, endereco }: PropsDaTela) {
  const { vista, competencia, referencia, data, anotacao, ocorrencia } = endereco;
  const periodo = periodoDa(vista, competencia, referencia);
  const { carga, erro, carregando, recarregar } = usePeriodo(periodo.inicio, periodo.fim);
  const [busca, setBusca] = useState("");
  const campoDaBusca = useRef<HTMLDivElement>(null);
  const limparBusca = () => {
    setBusca("");
    campoDaBusca.current?.querySelector("input")?.focus();
  };
  // Mês da Agenda em que os dias anteriores estão à vista.
  const [anterioresDe, setAnterioresDe] = useState<string | null>(null);
  const porData = vista === "semana" || vista === "dia";
  const [escondidas, setEscondidas] = useState(() => lerEscondidas(usuario));
  const retida = useRetidoAoVoltar(anotacao ? `${anotacao}|${ocorrencia ?? ""}` : null);
  const [notaId, diaDaNota] = retida.valor?.split("|") ?? [];
  const nova = notaId === NOVA;
  useDialogoAcessivel(notaId !== undefined);
  const [diaNovo, setDiaNovo] = useState<string | null>(null);
  const hoje = carga?.visao.hoje ?? null;

  const alternar = (camada: CalendarLayer) => {
    const novas = escondidas.includes(camada) ? escondidas.filter((c) => c !== camada) : [...escondidas, camada];
    setEscondidas(novas);
    gravarEscondidas(usuario, novas);
  };

  // Depois de salvar, o que foi gravado precisa estar à vista: se caiu fora da grade, vai para o mês dele.
  const gravou = (salvo: CalendarNoteInput | null) => {
    const destino = salvo && foraDaGrade(salvo, periodo) ? salvo.startDate : null;
    retida.setAPerder(false);
    if (vista === "agenda" && salvo && hoje && salvo.startDate < hoje && salvo.startDate.startsWith(competencia)) setAnterioresDe(competencia);
    // Datas que a navegação não alcança ficam onde está: o diálogo sempre fecha.
    if (destino && isValidCompetence(destino.slice(0, 7))) return porData ? endereco.irParaData(destino) : endereco.irPara(destino.slice(0, 7));
    if (salvo && data && saiuDoDia(salvo, data, periodo)) setDiaNovo(salvo.startDate);
    endereco.fecharAnotacao();
    recarregar();
  };
  // Só depois de a anotação sair do endereço o painel aberto passa para a data nova.
  useEffect(() => {
    if (!diaNovo || anotacao) return;
    endereco.trocarDia(diaNovo);
    setDiaNovo(null);
  }, [diaNovo, anotacao]); // eslint-disable-line react-hooks/exhaustive-deps -- endereco muda a cada render
  const fecharNota = () => {
    retida.setAPerder(false);
    endereco.fecharAnotacao();
  };
  // No Mês a grade mostra dias vizinhos: só vale "hoje" se o mês olhado for o dele.
  // "Nova anotação" não espera o calendário: sem a resposta dele (carregando ou falhou), o "hoje" é o
  // que vem com as opções do formulário. Sempre o do servidor, nunca o relógio do aparelho.
  const dataDaNova = (hojeDasOpcoes: string) => {
    const agora = hoje ?? hojeDasOpcoes;
    const noPeriodo = vista === "mes" ? agora.startsWith(competencia) : periodo.dias.includes(agora);
    return data ?? (vista === "dia" ? referencia : noPeriodo ? agora : porData ? periodo.inicio : `${competencia}-01`);
  };
  const trocarVista = (nova: string) => { gravarVista(usuario, nova as Vista); endereco.trocarVista(nova as Vista); };
  const abertura = { aoAbrirDia: endereco.abrirDia, aoAbrirAnotacao: endereco.abrirAnotacao };
  // Na visão do Dia a tela já é o dia: nada ali "abre o dia".
  const noDia = vista === "dia";

  return (
    <div className="cal-pagina">
      {vista === "semana" || vista === "dia" ? (
        <CabecalhoDePeriodo vista={vista} periodo={periodo} referencia={referencia} carregando={carregando} atualizado={carga?.em ?? null}
          hoje={hoje ?? dataLocalIso(new Date())} aoIr={endereco.irParaData} aoRecarregar={recarregar} />
      ) : (
        <MonthHeader eyebrow="Visão geral · Calendário" competence={competencia} loading={carregando} updatedAt={carga?.em ?? null}
          onChange={endereco.irPara} onStep={(passo) => endereco.irPara(shiftCompetence(competencia, passo))} onToday={() => endereco.irPara(competenceOf(new Date()))} onRefresh={recarregar} />
      )}
      <div className="cal-barra">
        <Tabs tabs={[...VISTAS]} value={vista} onChange={trocarVista} className="cal-vistas" aria-label="Visão do calendário" idBase={ABAS} />
        <div className="cal-busca" ref={campoDaBusca}>
          <TextField label="Buscar no período" type="search" value={busca} maxLength={60} onChange={(e) => setBusca(e.target.value)} />
          {busca && <IconButton icon={<X size={16} />} label="Limpar busca" onClick={limparBusca} />}
        </div>
        <div className="cal-botoes">
          {/* Todos que veem o Calendário anotam ao menos o que é só deles. */}
          <Button size="sm" leadingIcon={<Plus size={16} />} onClick={() => endereco.abrirAnotacao(NOVA)}>Nova anotação</Button>
          {pode.verLousa && <Link to="/calendario/lousa" className="cal-link-botao"><MonitorPlay size={16} aria-hidden /> Modo Lousa</Link>}
          {pode.cadastros.length > 0 && <Button size="sm" variant="secondary" leadingIcon={<Settings size={16} />} onClick={() => endereco.trocarAba(pode.cadastros[0])}>Configurar</Button>}
        </div>
      </div>
      {erro && <Alert tone="error" role="alert">{erro} <Button variant="secondary" size="sm" onClick={recarregar}>Tentar de novo</Button></Alert>}
      {carga ? (
        <>
          {!noDia && <Atencao key={`${periodo.inicio}:${periodo.fim}`} visao={carga.visao} aoAbrirDia={endereco.abrirDia} aoAbrirAnotacao={endereco.abrirAnotacao} />}
          <Camadas fontes={carga.visao.fontes} escondidas={escondidas} aoAlternar={alternar} aoRecarregar={recarregar} />
          <div role="tabpanel" id={idDoPainel(ABAS)} aria-labelledby={abaDoPainel(ABAS, vista)} className="cal-painel">
          {busca.trim() ? <Busca texto={busca} visao={carga.visao} periodo={periodo} escondidas={escondidas} {...abertura} aoAbrirDia={noDia ? undefined : endereco.abrirDia} />
            : vista === "mes" ? <GradeDoMes competencia={competencia} visao={carga.visao} escondidas={escondidas} aoAbrir={endereco.abrirDia} />
            : vista === "semana" ? <Semana visao={carga.visao} dias={periodo.dias} escondidas={escondidas} {...abertura} />
            : vista === "agenda" ? <Agenda visao={carga.visao} dias={periodo.dias} escondidas={escondidas} {...abertura}
                comAnteriores={anterioresDe === competencia} aoAlternarAnteriores={() => setAnterioresDe((m) => (m === competencia ? null : competencia))} />
            : (
              <div className="cal-um-dia">
                <h2 className="mh-sr-only">Programação do dia</h2>
                <ConteudoDoDia porTurno data={referencia} resumo={resumoDoDia(carga.visao, referencia, escondidas)} fontes={carga.visao.fontes} aoAbrirAnotacao={endereco.abrirAnotacao} />
              </div>
            )}
          </div>
        </>
      ) : !erro && <p className="cal-carregando" role="status">Carregando o calendário…</p>}
      <PainelDoDia data={notaId ? null : data} visao={carga?.visao ?? null} escondidas={escondidas} aoFechar={endereco.fecharDia}
        aoNova={() => endereco.abrirAnotacao(NOVA)} aoAbrirAnotacao={endereco.abrirAnotacao} falha={erro} aoRecarregar={recarregar} />
      {notaId && (
        <DialogoDaAnotacao key={notaId} id={nova ? null : notaId} dataInicial={dataDaNova} ocorrencia={diaDaNota || null} pode={pode} euId={usuario}
          saida={{ voltou: retida.voltou, continuar: () => endereco.abrirAnotacao(notaId, diaDaNota || undefined), aoMudarAPerder: retida.setAPerder }}
          aoFechar={fecharNota} aoGravar={gravou} aoConcluir={recarregar} />
      )}
    </div>
  );
}
