import React from "react";
import ReactDOM from "react-dom/client";
import { BrowserRouter } from "react-router-dom";
import { App } from "./App";
import { ToastProvider } from "./components/ui";
import { installMockFetch } from "./lib/mockUser";
import "./styles/tokens/index.css";
import "./styles/global.css";
import "./styles/kit.css";
import { paginaPublicaDe } from "./paginasPublicas";

// Dev-only: intercepta fetch da API quando ?mock-user=1 esta na URL.
// No-op em producao (isLocal=false). Deve rodar ANTES do createRoot para
// pegar as chamadas do primeiro useEffect (getMe, getMenuFavorites, ...).
installMockFetch();

// Vitrine dos componentes do Shine PDV: só no servidor de desenvolvimento (o build não leva o arquivo).
const Vitrine = import.meta.env.DEV && window.location.pathname === "/dev/componentes"
  ? React.lazy(() => import("./ui/dev/Vitrine"))
  : null;

const paginaPublica = Vitrine
  ? <React.Suspense fallback={null}><Vitrine /></React.Suspense>
  : paginaPublicaDe(window.location.pathname);
if (paginaPublica) {
  // O código do link está no endereço: não vai como referência para nenhum outro site.
  const semReferencia = document.createElement("meta");
  semReferencia.name = "referrer";
  semReferencia.content = "no-referrer";
  document.head.appendChild(semReferencia);
}

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    {paginaPublica ?? (
      <BrowserRouter>
        <ToastProvider>
          <App />
        </ToastProvider>
      </BrowserRouter>
    )}
  </React.StrictMode>
);
