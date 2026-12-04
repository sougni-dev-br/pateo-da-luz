import { Copy } from "lucide-react";
import { useEffect, useState } from "react";

import { Dialog } from "../../../components/ui/Dialog";
import { Alert, Button, TextField } from "../../../design-system";
import { useAvisoAoSair } from "../anotacoes/Descarte";
import type { Saida } from "../useRetidoAoVoltar";

/** O link recém-criado. É a única vez que ele existe: o servidor guarda só o hash do código. */
export function LinkGerado({ link, saida, aoFechar }: { link: string; saida: Saida; aoFechar: () => void }) {
  const [aviso, setAviso] = useState<string | null>(null);
  // Esc, toque fora, X ou "voltar" não fecham: perder o link aqui deixa um acesso que ninguém usa.
  const [insistiu, setInsistiu] = useState(false);
  const { voltou, continuar, aoMudarAPerder } = saida;
  useAvisoAoSair(true);
  useEffect(() => {
    aoMudarAPerder(true);
    return () => aoMudarAPerder(false);
  }, [aoMudarAPerder]);
  useEffect(() => {
    if (!voltou) return;
    setInsistiu(true);
    continuar();
  }, [voltou]); // eslint-disable-line react-hooks/exhaustive-deps -- continuar muda a cada render
  const copiar = async () => {
    try {
      await navigator.clipboard.writeText(link);
      setAviso("Link copiado.");
    } catch {
      setAviso("Selecione o link e copie manualmente.");
    }
  };
  return (
    <Dialog open onOpenChange={(abrir) => !abrir && setInsistiu(true)} title="Link da lousa" size="md">
      <div className="cal-form">
        <Alert tone="warning">Este link só aparece agora. Quem tiver o link vê a lousa: guarde-o e abra-o apenas na TV.</Alert>
        <TextField label="Link da lousa" readOnly value={link} onFocus={(e) => e.currentTarget.select()} />
        {aviso && <p className="cal-nota" role="status">{aviso}</p>}
        {insistiu && <Alert tone="info" role="alert">O link não volta a aparecer. Copie e feche pelo botão "Já guardei o link".</Alert>}
        <div className="cal-acoes">
          <Button type="button" variant="secondary" leadingIcon={<Copy size={16} />} onClick={() => void copiar()}>Copiar link</Button>
          <span className="cal-acoes-fim"><Button type="button" onClick={aoFechar}>Já guardei o link</Button></span>
        </div>
      </div>
    </Dialog>
  );
}
