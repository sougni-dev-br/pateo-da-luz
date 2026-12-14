// Passa uma versão do piloto para o estável: o mesmo pacote, com um manifesto novo assinado.
//   npx tsx scripts/pdv/promover.ts --manifesto D:\versoes\manifesto-1.2.0-piloto.json --chave D:\chaves\shine-pdv.pem
import { readFileSync, writeFileSync } from "node:fs";

import { CHAVE_PUBLICA_DO_PDV } from "../../src/modules/pdv/atualizacao/chave-publica.js";
import { abrirManifesto } from "../../src/modules/pdv/atualizacao/manifesto.js";
import { assinar } from "./chaves.js";
import { criarPerguntaDeSenha, lerOpcoes } from "./terminal.js";

async function promover() {
  const opcoes = lerOpcoes(process.argv.slice(2));
  const origem = opcoes.get("manifesto")?.[0];
  const chave = opcoes.get("chave")?.[0];
  if (!origem || !chave) throw new Error("Use --manifesto <manifesto do piloto> --chave <chave privada>.");
  const manifesto = abrirManifesto(readFileSync(origem), readFileSync(`${origem}.sig`, "utf8"), CHAVE_PUBLICA_DO_PDV);
  if (manifesto.canal !== "piloto") throw new Error("Só o manifesto do piloto é promovido.");
  const destino = origem.replace(/-piloto\.json$/, "-estavel.json");
  if (destino === origem) throw new Error("O arquivo do piloto termina em -piloto.json.");

  const terminal = criarPerguntaDeSenha(opcoes.has("senha-pela-entrada"));
  const senha = await terminal.perguntar("Senha da chave: ");
  terminal.fechar();
  const bytes = Buffer.from(`${JSON.stringify({ ...manifesto, canal: "estavel" }, null, 2)}\n`);
  const assinatura = assinar(bytes, readFileSync(chave, "utf8"), senha);
  abrirManifesto(bytes, assinatura, CHAVE_PUBLICA_DO_PDV);
  writeFileSync(destino, bytes, { flag: "wx" });
  writeFileSync(`${destino}.sig`, assinatura, { flag: "wx" });
  console.log(`Manifesto estável: ${destino}`);
}

promover().catch((erro: Error) => { console.error(erro.message); process.exitCode = 1; });
