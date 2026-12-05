import { Send } from "lucide-react";
import { useRef, useState, type FormEvent } from "react";
import { publicarComunicado } from "../../api/avisos";
import { Notice, useNotice } from "../../components/Notice";
import { ConfirmDialog } from "../../components/ui";
import { Button, Select, Textarea, TextField } from "../../design-system";
import {
  descricaoDoDestino, FORMULARIO_VAZIO, LIMITE_DO_TEXTO, LIMITE_DO_TITULO, montarComunicado, novaChaveDeEnvio,
  PRIORIDADES, problemaNoFormulario, type Formulario
} from "./comunicadoForm";
import { Destinatarios } from "./Destinatarios";

export type TelaParaLink = { path: string; label: string; group: string };

type Props = { telas: readonly TelaParaLink[]; onPublicado: () => void };

export function FormularioDeComunicado({ telas, onPublicado }: Props) {
  const [form, setForm] = useState<Formulario>(FORMULARIO_VAZIO);
  const [confirmando, setConfirmando] = useState(false);
  const [enviando, setEnviando] = useState(false);
  const { notice, setNotice } = useNotice(8000);
  const chave = useRef(novaChaveDeEnvio());
  // A chave só se repete no reenvio idêntico: conteúdo alterado é outro comunicado.
  const mudar = (parte: Partial<Formulario>) => {
    chave.current = novaChaveDeEnvio();
    setForm((atual) => ({ ...atual, ...parte }));
  };

  function revisar(evento: FormEvent) {
    evento.preventDefault();
    const problema = problemaNoFormulario(form);
    if (problema) setNotice({ tone: "error", message: problema });
    else setConfirmando(true);
  }

  async function publicar() {
    setConfirmando(false);
    setEnviando(true);
    try {
      const { destinatarios } = await publicarComunicado(montarComunicado(form, chave.current));
      chave.current = novaChaveDeEnvio();
      setForm(FORMULARIO_VAZIO);
      setNotice({ tone: "success", message: `Comunicado enviado para ${destinatarios} usuário(s).` });
      onPublicado();
    } catch (error) {
      setNotice({ tone: "error", message: error instanceof Error ? error.message : "Não foi possível publicar o comunicado." });
      // A resposta pode ter se perdido depois de publicar: o histórico mostra o que de fato saiu.
      onPublicado();
    } finally {
      setEnviando(false);
    }
  }

  return (
    <form className="comunicados-painel comunicados-form" onSubmit={revisar} noValidate>
      <h2>Novo comunicado</h2>
      <TextField label="Título" value={form.titulo} maxLength={LIMITE_DO_TITULO} onChange={(e) => mudar({ titulo: e.target.value })} />
      <Textarea
        label="Texto"
        rows={5}
        value={form.texto}
        maxLength={LIMITE_DO_TEXTO}
        hint={`${form.texto.length} de ${LIMITE_DO_TEXTO} caracteres`}
        onChange={(e) => mudar({ texto: e.target.value })}
      />
      <Select
        label="Ao tocar, abrir (opcional)"
        value={form.link}
        placeholder="Nenhuma tela: mostrar só o texto"
        options={telas.map((tela) => ({ value: tela.path, label: tela.label, group: tela.group }))}
        onChange={(e) => mudar({ link: e.target.value })}
      />
      <fieldset className="comunicados-grupo">
        <legend>Prioridade</legend>
        <div className="comunicados-prioridades">
          {PRIORIDADES.map((prioridade) => (
            <label key={prioridade.valor} className="comunicados-cartao">
              <input type="radio" name="prioridade" checked={form.prioridade === prioridade.valor} onChange={() => mudar({ prioridade: prioridade.valor })} />
              <strong>{prioridade.nome}</strong>
              <small>{prioridade.efeito}</small>
            </label>
          ))}
        </div>
      </fieldset>
      <Destinatarios form={form} onMudar={mudar} />
      <TextField label="Válido até (opcional)" type="date" value={form.validoAte} onChange={(e) => mudar({ validoAte: e.target.value })} />
      <Notice notice={notice} />
      <Button type="submit" leadingIcon={<Send size={16} aria-hidden />} disabled={enviando}>
        {enviando ? "Publicando…" : "Publicar comunicado"}
      </Button>
      <ConfirmDialog
        open={confirmando}
        title="Publicar comunicado?"
        description={`“${form.titulo.trim()}” será enviado para ${descricaoDoDestino(form)}. Depois de publicado não é possível apagar.`}
        confirmLabel="Publicar"
        onConfirm={() => void publicar()}
        onCancel={() => setConfirmando(false)}
      />
    </form>
  );
}
