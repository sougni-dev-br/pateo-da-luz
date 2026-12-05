import * as RadixDialog from "@radix-ui/react-dialog";
import type { Aviso } from "../../api/avisos";
import { resumoCurto } from "../../lib/avisos";
import { IconeDoAviso } from "./IconeDoAviso";
import "./avisos.css";

type Props = { avisos: Aviso[]; onVerAgora: () => void; onDepois: () => void };

/** Um modal só: vários avisos críticos aparecem agrupados. */
export function ModalCritico({ avisos, onVerAgora, onDepois }: Props) {
  const [primeiro] = avisos;
  if (!primeiro) return null;
  const varios = avisos.length > 1;
  return (
    <RadixDialog.Root open onOpenChange={(aberto) => { if (!aberto) onDepois(); }}>
      <RadixDialog.Portal>
        <RadixDialog.Overlay className="avisos-modal-fundo" />
        <RadixDialog.Content className="avisos-modal">
          <div className="avisos-modal-topo">
            <IconeDoAviso tipo={primeiro.type} />
            <RadixDialog.Title className="avisos-modal-titulo">
              {varios ? `${avisos.length} avisos importantes` : primeiro.title}
            </RadixDialog.Title>
          </div>
          <RadixDialog.Description asChild>
            <div className="avisos-modal-corpo">
              {varios ? (
                <ul>
                  {avisos.map((aviso) => (
                    <li key={aviso.id}>
                      <strong>{aviso.title}</strong>
                      <span>{resumoCurto(aviso.body)}</span>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="avisos-texto-inteiro">{primeiro.body}</p>
              )}
            </div>
          </RadixDialog.Description>
          <div className="avisos-modal-acoes">
            <button type="button" className="secondary-button" onClick={onDepois}>Depois</button>
            <button type="button" className="primary-button" onClick={onVerAgora}>Ver agora</button>
          </div>
        </RadixDialog.Content>
      </RadixDialog.Portal>
    </RadixDialog.Root>
  );
}
