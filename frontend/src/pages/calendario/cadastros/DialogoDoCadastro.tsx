import { useState, type FormEvent, type ReactNode } from "react";

import { Dialog } from "../../../components/ui/Dialog";
import { Alert, Button } from "../../../design-system";
import { useDialogoAcessivel } from "../../planejamento/useDialogoAcessivel";
import { Descarte, useAvisoAoSair } from "../anotacoes/Descarte";
import { mensagemDe } from "../anotacoes/formulario";

type Props = { titulo: string; sujo: boolean; children: ReactNode; gravar: () => Promise<unknown>; aoGravar: () => void; aoFechar: () => void };

/** Casca comum dos dois cadastros: salvar, mostrar a recusa do servidor e fechar. */
export function DialogoDoCadastro({ titulo, sujo, children, gravar, aoGravar, aoFechar }: Props) {
  const [falha, setFalha] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const [descartando, setDescartando] = useState(false);
  useDialogoAcessivel(true);
  useAvisoAoSair(sujo);
  const fechar = () => { if (ocupado) return; if (sujo) setDescartando(true); else aoFechar(); };
  async function salvar(evento: FormEvent) {
    evento.preventDefault();
    setOcupado(true);
    setFalha(null);
    try {
      await gravar();
      aoGravar();
    } catch (x) {
      setFalha(mensagemDe(x, "Não foi possível salvar."));
      setOcupado(false);
    }
  }
  return (
    <Dialog open onOpenChange={(abrir) => !abrir && fechar()} title={titulo} size="md">
      <form className="cal-form" onSubmit={salvar} noValidate>
        <fieldset className="cal-campos" disabled={ocupado}>{children}</fieldset>
        {falha && <Alert tone="error" role="alert">{falha}</Alert>}
        <div className="cal-acoes">
          <span className="cal-acoes-fim">
            <Button type="button" variant="secondary" disabled={ocupado} onClick={fechar}>Cancelar</Button>
            <Button type="submit" disabled={ocupado}>Salvar</Button>
          </span>
        </div>
      </form>
      {descartando && <Descarte aoDescartar={aoFechar} aoContinuar={() => setDescartando(false)} />}
    </Dialog>
  );
}
