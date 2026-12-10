// Entrada das telas do servidor da loja (A3, PR (b)): só o PDV do aparelho pareado. O ERP não vai junto.
import React from "react";
import ReactDOM from "react-dom/client";

import { TerminalDoPdv } from "./pages/pdv/TerminalDoPdv";
import "./ui/base";
import "./styles/tokens/index.css";
import "./styles/global.css";
import "./styles/kit.css";

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <TerminalDoPdv />
  </React.StrictMode>
);
