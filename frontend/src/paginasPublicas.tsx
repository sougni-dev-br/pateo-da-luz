import React from "react";

import { RecarregaSeFalhar } from "./pages/calendario/lousa/RecarregaSeFalhar";

// Link da ficha cadastral (/ficha/<código>): página pública, fora do login e do menu do
// sistema. Carregada à parte para quem abre pelo celular não baixar o ERP inteiro.
const FichaPublica = React.lazy(() => import("./pages/fichaPublica/FichaPublica"));
// Modo Lousa da TV (/lousa#<código>): também fora do login.
const LousaPublica = React.lazy(() => import("./pages/calendario/lousa/LousaPublica"));
// PDV do aparelho pareado (/pdv-terminal): login próprio do PDV, fora do login e do menu do ERP (decisão D7).
const PdvTerminal = React.lazy(() => import("./pages/pdv/TerminalDoPdv"));

const semEspera = (pagina: React.ReactElement) => <React.Suspense fallback={null}>{pagina}</React.Suspense>;

/** A página sem login que atende o caminho; `null` quando é o sistema. */
export function paginaPublicaDe(caminho: string): React.ReactElement | null {
  // Sem a recarga da lousa: quem preenche a ficha no celular não pode ter a página recarregada sozinha.
  if (/^\/ficha\/[^/]+\/?$/.test(caminho)) return semEspera(<FichaPublica />);
  if (/^\/pdv-terminal\/?$/.test(caminho)) return semEspera(<PdvTerminal />);
  if (/^\/lousa\/?$/.test(caminho)) return <RecarregaSeFalhar>{semEspera(<LousaPublica />)}</RecarregaSeFalhar>;
  return null;
}
