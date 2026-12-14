// Início do programa da loja. Confere o ambiente, sobe a API do aparelho e as duas rotinas que são da loja.
// Escuta só na própria máquina até o PR do HTTPS (A3, PR (g)): sem conexão segura o aparelho não funciona, e
// publicar na rede em HTTP exporia a senha do PDV.
import { existsSync } from "node:fs";
import { resolve } from "node:path";

import { env } from "./config/env.js";
import { criarAppDaLoja } from "./loja-app.js";
import { iniciarRecuperacaoDeNotas } from "./modules/fiscal/emissao/emissao.service.js";
import { impressaoDaLoja, problemasDoAmbiente } from "./modules/pdv/loja/ambiente.js";
import { criarServicoDeAtualizacao, iniciarProcuraDeVersao } from "./modules/pdv/atualizacao/servico.js";
import { criarBackupDiarioDaLoja } from "./modules/pdv/backup/servico.js";
import { iniciarBackupDiario } from "./modules/pdv/backup/diario.js";
import { VERSAO_DO_PDV } from "./modules/pdv/loja/versao.js";
import { iniciarImpressaoDaProducao } from "./modules/pdv/producao/producao.service.js";

const impressao = impressaoDaLoja(process.env);
if (impressao !== undefined) process.env.PDV_IMPRESSAO_REDE = impressao;

const problemas = problemasDoAmbiente(process.env, new Date().getTimezoneOffset());
if (problemas.length > 0) {
  console.error(`O PDV da loja não pode iniciar:\n- ${problemas.join("\n- ")}`);
  process.exit(1);
}

// Em desenvolvimento vale o build do próprio repositório; na loja o instalador define PDV_TELAS_DIR.
const telas = process.env.PDV_TELAS_DIR ?? resolve(process.cwd(), "../frontend/dist-loja");
if (!existsSync(telas)) console.warn("Telas não encontradas: só a API vai responder. Gere com npm run build:loja no frontend.");

process.on("unhandledRejection", (reason) => console.error("Promessa rejeitada sem tratamento", reason));

const atualizacao = criarServicoDeAtualizacao();
const backupDiario = criarBackupDiarioDaLoja();

criarAppDaLoja({ telas: existsSync(telas) ? telas : undefined, atualizacao: atualizacao.rotas }).listen(env.port, "127.0.0.1", () => {
  console.log(`PDV da loja ${VERSAO_DO_PDV} em http://127.0.0.1:${env.port}`);
  // NFC-e em contingência ou sem resposta: transmite e consulta a cada minuto.
  iniciarRecuperacaoDeNotas();
  iniciarImpressaoDaProducao();
  if (atualizacao.procurador) iniciarProcuraDeVersao(atualizacao.procurador);
  if (backupDiario) iniciarBackupDiario(backupDiario);
});
