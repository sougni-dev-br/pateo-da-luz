import { useEffect, useRef, useState, type FormEvent } from "react";

import {
  createCalendarNote, deleteCalendarNote, getCalendarNote, getCalendarOptions, setCalendarNoteDone, updateCalendarNote,
  type CalendarCategory, type CalendarNote, type CalendarNoteInput,
} from "../../../api/client";
import { Dialog } from "../../../components/ui/Dialog";
import { Alert, Button } from "../../../design-system";
import { useDialogoAcessivel } from "../../planejamento/useDialogoAcessivel";
import { CamposDaAnotacao } from "./Campos";
import { Descarte, useAvisoAoSair } from "./Descarte";
import { conferir, formularioDe, formularioNovo, mensagemDe, paraEnvio, type Erros, type Formulario } from "./formulario";

type Permissoes = { criar: boolean; editar: boolean; excluir: boolean };
type Props = {
  /** null = anotação nova. */
  id: string | null;
  dataInicial: string;
  /** Dia em que a ocorrência aberta começa (só importa para concluir uma série). */
  ocorrencia: string | null;
  pode: Permissoes;
  aoFechar: () => void;
  /** Gravou ou excluiu: o mês precisa recarregar. `salvo` é null na exclusão. */
  aoGravar: (salvo: CalendarNoteInput | null) => void;
  aoConcluir: () => void;
};

type Carga = { nota: CalendarNote | null; categorias: CalendarCategory[] };

function useCarga(id: string | null) {
  const [carga, setCarga] = useState<Carga | null>(null);
  const [falha, setFalha] = useState<string | null>(null);
  useEffect(() => {
    let vale = true;
    Promise.all([getCalendarOptions(), id ? getCalendarNote(id) : null])
      .then(([opcoes, nota]) => {
        if (!vale) return;
        // A categoria da anotação pode ter sido desativada depois: continua escolhida.
        const falta = nota && !opcoes.categorias.some((c) => c.id === nota.categoryId);
        setCarga({ nota, categorias: falta ? [...opcoes.categorias, { ...nota.category, isActive: false, sortOrder: 999 }] : opcoes.categorias });
      })
      .catch((x) => { if (vale) setFalha(mensagemDe(x, "Não foi possível carregar a anotação.")); });
    return () => { vale = false; };
  }, [id]);
  return { carga, falha };
}

export function DialogoDaAnotacao(props: Props) {
  const { carga, falha } = useCarga(props.id);
  const [sujo, setSujo] = useState(false);
  const [descartando, setDescartando] = useState(false);
  const [ocupado, setOcupado] = useState(false);
  useDialogoAcessivel(true);
  useAvisoAoSair(sujo);
  // No meio de uma gravação não se fecha: o resultado ainda vai chegar.
  const fechar = () => { if (ocupado) return; if (sujo) setDescartando(true); else props.aoFechar(); };
  return (
    <Dialog open onOpenChange={(abrir) => !abrir && fechar()} title={props.id ? "Anotação" : "Nova anotação"} size="md">
      {falha && <Alert tone="error" role="alert">{falha}</Alert>}
      {!carga && !falha && <p className="cal-carregando" role="status">Carregando…</p>}
      {carga && <Editor {...props} carga={carga} ocupado={ocupado} aoOcupar={setOcupado} aoSujar={() => setSujo(true)} aoCancelar={fechar} />}
      {descartando && <Descarte aoDescartar={props.aoFechar} aoContinuar={() => setDescartando(false)} />}
    </Dialog>
  );
}

type EditorProps = Props & { carga: Carga; ocupado: boolean; aoOcupar: (ocupado: boolean) => void; aoSujar: () => void; aoCancelar: () => void };

function Editor({ id, dataInicial, ocorrencia, pode, carga, ocupado, aoOcupar: setOcupado, aoSujar, aoCancelar, aoGravar, aoConcluir }: EditorProps) {
  const [nota, setNota] = useState(carga.nota);
  const [valor, setValor] = useState<Formulario>(() => (carga.nota ? formularioDe(carga.nota) : formularioNovo(dataInicial)));
  const [erros, setErros] = useState<Erros>({});
  const [falha, setFalha] = useState<string | null>(null);
  const [excluindo, setExcluindo] = useState(false);
  const podeGravar = id ? pode.editar : pode.criar;
  const serie = nota !== null && nota.recurrence !== "NENHUMA";

  // O "voltar" do navegador fecha mesmo durante a gravação: a resposta não pode navegar de novo.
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
    void executar(() => (id ? updateCalendarNote(id, dados) : createCalendarNote(dados)), () => aoGravar(dados), "Não foi possível salvar.");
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
        <CamposDaAnotacao valor={valor} erros={erros} categorias={carga.categorias} completo={id !== null} aoMudar={(novo) => { setValor(novo); aoSujar(); }} />
      </fieldset>
      {nota?.createdByName && <p className="cal-nota">Criada por {nota.createdByName}{nota.updatedByName ? ` · alterada por ${nota.updatedByName}` : ""}.</p>}
      {falha && <Alert tone="error" role="alert">{falha}</Alert>}
      <div className="cal-acoes">
        {nota && pode.editar && (!serie || diaDaConclusao) && (
          <Button type="button" variant="secondary" disabled={ocupado} onClick={concluir}>{concluida ? "Reabrir" : "Concluir"}{sufixo}</Button>
        )}
        {nota && pode.excluir && !excluindo && <Button type="button" variant="secondary" disabled={ocupado} onClick={() => setExcluindo(true)}>Excluir</Button>}
        {excluindo && (
          <>
            <Button type="button" variant="danger" disabled={ocupado} onClick={() => void executar(() => deleteCalendarNote(id!), () => aoGravar(null), "Não foi possível excluir.")}>Confirmar exclusão</Button>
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
