import { Plus, Settings } from "lucide-react";
import { useCallback, useEffect, useState } from "react";

import { getCalendar, type CalendarLayer, type CalendarNoteInput, type CalendarView } from "../../api/client";
import { MonthHeader } from "../../components/MonthHeader";
import { useSession } from "../../context/SessionContext";
import { Alert, Button } from "../../design-system";
import { hasPermission } from "../../lib/permissions";
import { competenceOf, isValidCompetence, shiftCompetence } from "../dashboard/logic";
import { useDialogoAcessivel } from "../planejamento/useDialogoAcessivel";
import { DialogoDaAnotacao } from "./anotacoes/DialogoDaAnotacao";
import { Cadastros, type AbaDoCadastro } from "./cadastros/Cadastros";
import "./calendario.css";
import { Camadas } from "./Camadas";
import { GradeDoMes } from "./GradeDoMes";
import { dataValida, foraDaGrade, gradeDoMes, gravarEscondidas, saiuDoDia, lerEscondidas } from "./logica";
import { PainelDoDia } from "./PainelDoDia";
import { NOVA, useEndereco } from "./useEndereco";
import { useRetidoAoVoltar } from "./useRetidoAoVoltar";

type Carga = { competencia: string; visao: CalendarView; em: Date };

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
  const pode = {
    criar: hasPermission(user, "calendar", "create"), editar: hasPermission(user, "calendar", "edit"),
    excluir: hasPermission(user, "calendar", "delete"), administrar: hasPermission(user, "calendar", "admin"),
  };
  const endereco = useEndereco();
  const { competencia, data, anotacao, ocorrencia, config } = endereco;
  const cadastro = useRetidoAoVoltar<AbaDoCadastro>(config);
  const aba = cadastro.valor;

  if (aba && pode.administrar) {
    const saida = { voltou: cadastro.voltou, continuar: () => endereco.trocarAba(aba), concluirVolta: endereco.fecharConfiguracao, aoMudarAPerder: cadastro.setAPerder };
    return <Cadastros aba={aba} saida={saida} aoTrocar={endereco.trocarAba} aoVoltar={endereco.fecharConfiguracao} />;
  }
  return <Mes usuario={usuario} pode={pode} endereco={endereco} competencia={competencia} data={data} anotacao={anotacao} ocorrencia={ocorrencia} />;
}

type PropsDoMes = {
  usuario: string;
  pode: { criar: boolean; editar: boolean; excluir: boolean; administrar: boolean };
  endereco: ReturnType<typeof useEndereco>;
  competencia: string; data: string | null; anotacao: string | null; ocorrencia: string | null;
};

function Mes({ usuario, pode, endereco, competencia, data, anotacao, ocorrencia }: PropsDoMes) {
  const { carga, erro, carregando, recarregar } = useMes(competencia);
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
    const destino = salvo && foraDaGrade(salvo, gradeDoMes(competencia)) ? salvo.startDate.slice(0, 7) : null;
    retida.setAPerder(false);
    // Datas que a navegação não alcança ficam no mês atual: o diálogo sempre fecha.
    if (destino && isValidCompetence(destino)) return endereco.irPara(destino);
    if (salvo && data && saiuDoDia(salvo, data, gradeDoMes(competencia))) setDiaNovo(salvo.startDate);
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
  const dataDaNova = data ?? (hoje?.startsWith(competencia) ? hoje : `${competencia}-01`);

  return (
    <div className="cal-pagina">
      <MonthHeader eyebrow="Visão geral · Calendário" competence={competencia} loading={carregando} updatedAt={carga?.em ?? null}
        onChange={endereco.irPara} onStep={(passo) => endereco.irPara(shiftCompetence(competencia, passo))} onToday={() => endereco.irPara(competenceOf(new Date()))} onRefresh={recarregar} />
      {(pode.criar || pode.administrar) && (
        <div className="cal-barra">
          {pode.criar && <Button size="sm" leadingIcon={<Plus size={16} />} onClick={() => endereco.abrirAnotacao(NOVA)}>Nova anotação</Button>}
          {pode.administrar && <Button size="sm" variant="secondary" leadingIcon={<Settings size={16} />} onClick={() => endereco.trocarAba("categorias")}>Configurar</Button>}
        </div>
      )}
      {erro && <Alert tone="error" role="alert">{erro} <Button variant="secondary" size="sm" onClick={recarregar}>Tentar de novo</Button></Alert>}
      {carga ? (
        <>
          <Camadas fontes={carga.visao.fontes} escondidas={escondidas} aoAlternar={alternar} aoRecarregar={recarregar} />
          <GradeDoMes competencia={competencia} visao={carga.visao} escondidas={escondidas} aoAbrir={endereco.abrirDia} />
        </>
      ) : !erro && <p className="cal-carregando" role="status">Carregando o calendário…</p>}
      <PainelDoDia data={notaId ? null : data} visao={carga?.visao ?? null} escondidas={escondidas} aoFechar={endereco.fecharDia}
        aoNova={pode.criar ? () => endereco.abrirAnotacao(NOVA) : undefined} aoAbrirAnotacao={endereco.abrirAnotacao} />
      {notaId && (!nova || (pode.criar && (data !== null || hoje !== null))) && (
        <DialogoDaAnotacao key={notaId} id={nova ? null : notaId} dataInicial={dataDaNova} ocorrencia={diaDaNota || null} pode={pode}
          saida={{ voltou: retida.voltou, continuar: () => endereco.abrirAnotacao(notaId, diaDaNota || undefined), aoMudarAPerder: retida.setAPerder }}
          aoFechar={fecharNota} aoGravar={gravou} aoConcluir={recarregar} />
      )}
    </div>
  );
}
