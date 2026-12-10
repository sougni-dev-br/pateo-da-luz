// O terminal do PDV montado sozinho, fora do ERP: na página pública /pdv-terminal e no servidor da loja. A gestão do
// aparelho guarda a aba no endereço, por isso precisa de um roteador próprio.
import { BrowserRouter } from "react-router-dom";

import PdvTerminal from "./PdvTerminal";

export function TerminalDoPdv() {
  return (
    <BrowserRouter>
      <PdvTerminal />
    </BrowserRouter>
  );
}

export default TerminalDoPdv;
