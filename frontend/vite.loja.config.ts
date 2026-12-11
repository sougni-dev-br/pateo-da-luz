// Build das telas do servidor da loja (A3, PR (b)): só o PDV, funcionando sem internet. `npm run build:loja`.
import { readFileSync } from "node:fs";

import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

/** Tira o `@import` de folha de fora (a fonte do Google): sem internet a tela não pode esperar por ela. */
const semFolhaDeFora = {
  postcssPlugin: "pdv-loja-sem-folha-de-fora",
  AtRule: {
    import(regra: { params: string; remove: () => void }) {
      if (/https?:\/\//.test(regra.params)) regra.remove();
    }
  }
};

// A mesma versão do programa: as telas recarregam quando o servidor informa outra.
const versao = /VERSAO_DO_PDV = "(\d+\.\d+\.\d+)"/.exec(
  readFileSync(new URL("../backend/src/modules/pdv/loja/versao.ts", import.meta.url), "utf-8")
)?.[1];
if (!versao) throw new Error("Versão do PDV não encontrada em backend/src/modules/pdv/loja/versao.ts.");

export default defineConfig({
  plugins: [react()],
  // Fixos, para o .env.production do ERP não apontar as telas da loja para a nuvem.
  define: {
    "import.meta.env.VITE_API_URL": JSON.stringify("/api"),
    "import.meta.env.VITE_BACKEND_TARGET_URL": JSON.stringify(""),
    "import.meta.env.VITE_PDV_DA_LOJA": JSON.stringify("true"),
    "import.meta.env.VITE_PDV_VERSAO": JSON.stringify(versao)
  },
  css: { postcss: { plugins: [semFolhaDeFora] } },
  build: {
    outDir: "dist-loja",
    rollupOptions: { input: "loja.html" }
  }
});
