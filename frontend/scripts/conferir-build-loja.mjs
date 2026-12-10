// Confere o build das telas da loja (A3, PR (b)): ele precisa funcionar sem internet e falar só com o próprio
// servidor. Roda depois de todo `npm run build:loja` e derruba o build se algo escapar.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const raiz = fileURLToPath(new URL("../dist-loja", import.meta.url));
const PROIBIDOS = [
  ["fonte buscada na internet", /fonts\.(?:googleapis|gstatic)\.com/],
  ["API da nuvem", /onrender\.com/],
  ["endereço do ERP", /pateo\.sougni\.com/],
];

const arquivos = (pasta) => readdirSync(pasta, { withFileTypes: true })
  .flatMap((i) => (i.isDirectory() ? arquivos(join(pasta, i.name)) : [join(pasta, i.name)]));

const problemas = [];
if (!existsSync(join(raiz, "loja.html"))) problemas.push("falta dist-loja/loja.html");
else {
  for (const arquivo of arquivos(raiz).filter((a) => /\.(?:html|js|css)$/.test(a))) {
    const texto = readFileSync(arquivo, "utf8");
    for (const [nome, padrao] of PROIBIDOS) if (padrao.test(texto)) problemas.push(`${nome} em ${arquivo.slice(raiz.length + 1)}`);
  }
}
if (problemas.length > 0) {
  console.error(`Build da loja recusado:\n- ${problemas.join("\n- ")}`);
  process.exit(1);
}
console.log("Build da loja conferido: sem endereço de fora.");
