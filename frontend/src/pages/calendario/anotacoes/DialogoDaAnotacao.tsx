import { useEffect, useRef, useState, type FormEvent } from "react";

import {
  createCalendarNote, deleteCalendarNote, getCalendarNote, getCalendarOptions, setCalendarNoteDone, updateCalendarNote,
  type CalendarArea, type CalendarCategory, type CalendarNote, type CalendarNoteInput,
} from "../../../api/client";
import { Dialog } from "../../../components/ui/Dialog";
import { Alert, Button } from "../../../design-system";
import { CamposDaAnotacao } from "./Campos";
import type { Saida } from "../useRetidoAoVoltar";
import { Descarte, useAvisoAoSair } from "./Descarte";
import { conferir, formularioDe, formularioNovo, mensagemDe, paraEnvio, type Erros, type Formulario } from "./formulario";
import { opcoesDeQuemVe } from "./quemVeRegras";
import { useSaida } from "./useSaida";

type Permissoes = { criar: boolean; editar: boolean; excluir: boolean };
type Props = {
  /** null = anotação nova. */
  id: string | null;
  /** Data de uma anotação nova, a partir do "hoje" que o servidor manda com as opções. */
  dataInicial: (hojeDoServidor: string) => string;
  /** Dia em que a ocorrência aberta começa (só importa para concluir uma série). */
  ocorrencia: string | null;
  pode: Permissoes;
  /** Quem está usando: não entra na lista de pessoas. */
  euId: string;
  saida: Saida;
  aoFechar: () => void;
  /** Gravou ou excluiu: o mês precisa recarregar. `salvo` é null na exclusão. */
  aoGravar: (salvo: CalendarNoteInput | null) => void;
  aoConcluir: () => void;
};

type Carga = { nota: CalendarNote | null; categorias: CalendarCategory[]; ambientes: CalendarArea[]; hoje: string };

function useCarga(id: string | null, ocorrencia: string | null) {
  const [carga, setCarga] = useState<Carga | null>(null);
  const [falha, setFalha] = useState<string | null>(null);
  useEffect(() => {
    let vale = true;
    Promise.all([getCalendarOptions(), id ? getCalendarNote(id, ocorrencia ?? undefined) : null])
      .then(([opcoes, nota]) => {
        if (!vale) return;
        // A categoria da anotação pode ter sido desativada depois: continua escolhida.
        const falta = nota && !opcoes.categorias.some((c) => c.id === nota.categoryId);
        const categorias = falta ? [...opcoes.categorias, { ...nota.category, isActive: false, sortOrder: 999 }] : opcoes.categorias;
        setCarga({ nota, categorias, ambientes: opcoes.ambientes, hoje: opcoes.hoje });
      })
      .catch((x) => { if (vale) setFalha(mensagemDe(x, "Não foi possível carregar a anotação.")); });
    return () => { vale = false; };
  }, [id, ocorrencia]);
  return { carga, falha };
}

export function DialogoDaAnotacao(props: Props) {
  const { carga, falha } = useCarga(props.id, props.ocorrencia);
  const [sujo, setSujo] = useState(false);
  const [ocupado, setOcupado] = useState(false);
  useAvisoAoSair(sujo);
  const { perguntando, fechar, continuarEditando, descartar } = useSaida({ sujo, ocupado, saida: props.saida, aoFechar: props.aoFechar });
  return (
    <Dialog open onOpenChange={(abrir) => !abrir && fechar()} title={props.id ? "Anotação" : "Nova anotação"} size="md">
      {falha && <Alert tone="error" role="alert">{falha}</Alert>}
      {!carga && !falha && <p className="cal-carregando" role="status">Carregando…</p>}
      {carga && <Editor {...props} carga={carga} ocupado={ocupado} aoOcupar={setOcupado} aoSujar={() => setSujo(true)} aoLimpar={() => setSujo(false)} aoCancelar={fechar} />}
      {perguntando && <Descarte aoDescartar={descartar} aoContinuar={continuarEditando} />}
    </Dialog>
  );
}

type EditorProps = Props & { carga: Carga; ocupado: boolean; aoOcupar: (ocupado: boolean) => void; aoSujar: () => void; aoLimpar: () => void; aoCancelar: () => void };

function Editor({ id, dataInicial, ocorrencia, pode, euId, carga, ocupado, aoOcupar: setOcupado, aoSujar, aoLimpar, aoCancelar, aoGravar, aoConcluir }: EditorProps) {
  const [nota, setNota] = useState(carga.nota);
  const [valor, setValor] = useState<Formulario>(() => (carga.nota ? formularioDe(carga.nota) : formularioNovo(dataInicial(carga.hoje), pode.criar ? "PUBLICA" : "PRIVADA")));
  const [erros, setErros] = useState<Erros>({});
  const [falha, setFalha] = useState<string | null>(null);
  const [excluindo, setExcluindo] = useState(false);
  // Numa anotação que já existe, quem manda é o registro (o servidor diz o que a pessoa pode).
  const podeGravar = nota ? nota.can.edit : true;
  const serie = nota !== null && nota.recurrence !== "NENHUMA";

  // Se a tela sair durante a gravação, a resposta atualiza o mês sem navegar de novo.
  const aberto = useRef(true);
  useEffect(() => { aberto.current = true; return () => { aberto.current = false; }; }, []);

  async function executar<T>(acao: () => Promise<T>, depois: (r: T) => void, padrao: string) {
    setOcupado(true);
    setFalha(null);
    try {
      const resultado = await acao();
      if (!aberto.current) return aoConcluir();
      depois(resultado);
      setOcupado(false);
    } catch (x) {
      setFalha(mensagemDe(x, padrao));
      setOcupado(false);
    }
  }

  function salvar(evento: FormEvent) {
    evento.preventDefault();
    const encontrados = conferir(valor);
    setErros(encontrados);
    if (Object.keys(encontrados).length) return;
    const dados = paraEnvio(valor);
    const lidaEm = nota?.updatedAt;
    void executar(() => (id ? updateCalendarNote(id, lidaEm ? { ...dados, updatedAt: lidaEm } : dados) : createCalendarNote(dados)), () => { aoLimpar(); aoGravar(dados); }, "Não foi possível salvar.");
  }

  const diaDaConclusao = serie ? ocorrencia : null;
  const concluida = nota ? (serie ? nota.completedDates.includes(diaDaConclusao ?? "") : nota.done) : false;
  const sufixo = diaDaConclusao ? ` em ${diaDaConclusao.slice(8)}/${diaDaConclusao.slice(5, 7)}` : "";
  const concluir = () => void executar(
    () => setCalendarNoteDone(id!, { done: !concluida, ...(diaDaConclusao ? { date: diaDaConclusao } : {}) }),
    (nova) => { setNota(nova); aoConcluir(); }, "Não foi possível concluir.",
  );

  return (
    <form className="cal-form" onSubmit={salvar} noValidate>
      {serie && <p className="cal-nota">Anotação que se repete: o que for salvo ou excluído vale para a série inteira.</p>}
      <fieldset className="cal-campos" disabled={!podeGravar || ocupado}>
        <CamposDaAnotacao valor={valor} erros={erros} categorias={carga.categorias} ambientes={carga.ambientes} completo={id !== null} aoMudar={(novo) => { setValor(novo); aoSujar(); }}
          quemVe={{
            opcoes: opcoesDeQuemVe(carga.nota, pode), euId,
            podeMudar: carga.nota === null || carga.nota.mine,
            // Os nomes só são pedidos ao servidor por quem pode compartilhar.
            podeEscolher: podeGravar && pode.criar,
            atuais: { grupos: carga.nota?.sharedGroups ?? [], pessoas: carga.nota?.sharedUsers ?? [] },
          }} />
      </fieldset>
      {nota?.createdByName && <p className="cal-nota">Criada por {nota.createdByName}{nota.updatedByName ? ` · alterada por ${nota.updatedByName}` : ""}.</p>}
      {falha && <Alert tone="error" role="alert">{falha}</Alert>}
      <div className="cal-acoes">
        {nota && nota.can.complete && (!serie || diaDaConclusao) && (
          <Button type="button" variant="secondary" disabled={ocupado} onClick={concluir}>{concluida ? "Reabrir" : "Concluir"}{sufixo}</Button>
        )}
        {nota && nota.can.remove && !excluindo && <Button type="button" variant="secondary" disabled={ocupado} onClick={() => setExcluindo(true)}>Excluir</Button>}
        {excluindo && (
          <>
            <Button type="button" variant="danger" disabled={ocupado} onClick={() => void executar(() => deleteCalendarNote(id!), () => { aoLimpar(); aoGravar(null); }, "Não foi possível excluir.")}>Confirmar exclusão</Button>
            <Button type="button" variant="secondary" onClick={() => setExcluindo(false)}>Manter</Button>
          </>
        )}
        <span className="cal-acoes-fim">
          <Button type="button" variant="secondary" disabled={ocupado} onClick={aoCancelar}>{podeGravar ? "Cancelar" : "Voltar"}</Button>
          {podeGravar && <Button type="submit" disabled={ocupado}>Salvar</Button>}
        </span>
      </div>
    </form>
  );
}
