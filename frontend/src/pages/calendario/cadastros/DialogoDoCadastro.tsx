import { useState, type FormEvent, type ReactNode } from "react";

import { Dialog } from "../../../components/ui/Dialog";
import { Alert, Button } from "../../../design-system";
import { Descarte, useAvisoAoSair } from "../anotacoes/Descarte";
import { mensagemDe } from "../anotacoes/formulario";
import { useSaida } from "../anotacoes/useSaida";
import type { Saida } from "../useRetidoAoVoltar";

type Props = { titulo: string; sujo: boolean; saida: Saida; children: ReactNode; gravar: () => Promise<unknown>; aoGravar: () => void; aoFechar: () => void };

/** Casca comum dos dois cadastros: salvar, mostrar a recusa do servidor e fechar. */
export function DialogoDoCadastro({ titulo, sujo, saida, children, gravar, aoGravar, aoFechar }: Props) {
  const [falha, setFalha] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState(false);
  useAvisoAoSair(sujo);
  const { perguntando, fechar, continuarEditando, descartar } = useSaida({ sujo, ocupado, saida, aoFechar });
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
      {perguntando && <Descarte aoDescartar={descartar} aoContinuar={continuarEditando} />}
    </Dialog>
  );
}
