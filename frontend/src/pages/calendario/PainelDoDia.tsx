import * as Dialogo from "@radix-ui/react-dialog";
import { Plus, X } from "lucide-react";

import type { CalendarLayer, CalendarView } from "../../api/client";
import { Alert, Button } from "../../design-system";
import { useDialogoAcessivel } from "../planejamento/useDialogoAcessivel";
import { useEstreito } from "../planejamento/useEstreito";
import { Ausencias, ConteudoDoDia, type AbrirAnotacao } from "./ConteudoDoDia";
import { porExtenso, resumoDoDia } from "./logica";

type Props = {
  data: string | null; visao: CalendarView | null; escondidas: CalendarLayer[]; aoFechar: () => void;
  aoNova: () => void;
  /** Falha ao atualizar: o aviso da página fica atrás do painel. */
  falha: string | null; aoRecarregar: () => void;
  aoAbrirAnotacao: AbrirAnotacao;
};

/** Gaveta à direita no computador, tela cheia no celular. */
export function PainelDoDia({ data, visao, escondidas, aoFechar, aoNova, aoAbrirAnotacao, falha, aoRecarregar }: Props) {
  const estreito = useEstreito();
  const aberto = data !== null && visao !== null;
  useDialogoAcessivel(aberto);
  if (!aberto) return null;
  return (
    <Dialogo.Root open onOpenChange={(abrir) => !abrir && aoFechar()}>
      <Dialogo.Portal>
        <Dialogo.Overlay className="radix-dialog-overlay" />
        <Dialogo.Content className={`cal-gaveta${estreito ? " cal-gaveta-cheia" : ""}`} aria-describedby={undefined}>
          <header className="cal-gaveta-cabeca">
            <Dialogo.Title className="cal-gaveta-titulo">{porExtenso(data)}</Dialogo.Title>
            <Dialogo.Close className="cal-fechar" aria-label="Fechar"><X size={20} aria-hidden /></Dialogo.Close>
          </header>
          <div className="cal-gaveta-corpo">
            {falha && <Alert tone="error" role="alert">{falha} O que está abaixo pode estar desatualizado. <Button variant="secondary" size="sm" onClick={aoRecarregar}>Tentar de novo</Button></Alert>}
            <Button size="sm" className="cal-nova-no-dia" leadingIcon={<Plus size={16} />} onClick={aoNova}>Nova anotação neste dia</Button>
            <ConteudoDoDia data={data} resumo={resumoDoDia(visao, data, escondidas)} fontes={visao.fontes} aoAbrirAnotacao={aoAbrirAnotacao} />
            <Ausencias fontes={visao.fontes} />
          </div>
        </Dialogo.Content>
      </Dialogo.Portal>
    </Dialogo.Root>
  );
}
