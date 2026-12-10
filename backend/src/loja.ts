// Início do programa da loja. Confere o ambiente, sobe a API do aparelho e as duas rotinas que são da loja.
// Escuta só na própria máquina até o PR do HTTPS (A3, PR (g)): sem conexão segura o aparelho não funciona, e
// publicar na rede em HTTP exporia a senha do PDV.
import { env } from "./config/env.js";
import { criarAppDaLoja } from "./loja-app.js";
import { iniciarRecuperacaoDeNotas } from "./modules/fiscal/emissao/emissao.service.js";
import { problemasDoAmbiente } from "./modules/pdv/loja/ambiente.js";
import { iniciarImpressaoDaProducao } from "./modules/pdv/producao/producao.service.js";

const problemas = problemasDoAmbiente(process.env, new Date().getTimezoneOffset());
if (problemas.length > 0) {
  console.error(`O PDV da loja não pode iniciar:\n- ${problemas.join("\n- ")}`);
  process.exit(1);
}

process.on("unhandledRejection", (reason) => console.error("Promessa rejeitada sem tratamento", reason));

criarAppDaLoja().listen(env.port, "127.0.0.1", () => {
  console.log(`PDV da loja em http://127.0.0.1:${env.port}`);
  // NFC-e em contingência ou sem resposta: transmite e consulta a cada minuto.
  iniciarRecuperacaoDeNotas();
  iniciarImpressaoDaProducao();
});
