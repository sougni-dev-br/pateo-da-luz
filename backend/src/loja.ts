// Início do programa da loja. Confere o ambiente, sobe a API do aparelho e as duas rotinas que são da loja.
// Em HTTP escuta só a própria máquina: sem conexão segura o aparelho não funciona, e HTTP na rede exporia a senha do
// PDV. A rede abre em HTTPS quando há nome e certificado (loja/rede.ts).
import { existsSync } from "node:fs";
import { resolve } from "node:path";

import { env } from "./config/env.js";
import { criarAppDaLoja } from "./loja-app.js";
import { iniciarRecuperacaoDeNotas } from "./modules/fiscal/emissao/emissao.service.js";
import { problemasDoAmbiente } from "./modules/pdv/loja/ambiente.js";
import { abrirNaRede, configDaRede } from "./modules/pdv/loja/rede.js";
import { criarServicoDeAtualizacao, iniciarProcuraDeVersao } from "./modules/pdv/atualizacao/servico.js";
import { criarBackupDiarioDaLoja } from "./modules/pdv/backup/servico.js";
import { iniciarBackupDiario } from "./modules/pdv/backup/diario.js";
import { VERSAO_DO_PDV } from "./modules/pdv/loja/versao.js";
import { iniciarImpressaoDaProducao } from "./modules/pdv/producao/producao.service.js";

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

const app = criarAppDaLoja({ telas: existsSync(telas) ? telas : undefined, atualizacao: atualizacao.rotas });
const rede = configDaRede(process.env);
if (rede.problema) console.warn(`PDV na rede desligado: ${rede.problema}`);

app.listen(env.port, "127.0.0.1", () => {
  console.log(`PDV da loja ${VERSAO_DO_PDV} em http://127.0.0.1:${env.port}`);
  // NFC-e em contingência ou sem resposta: transmite e consulta a cada minuto.
  iniciarRecuperacaoDeNotas();
  iniciarImpressaoDaProducao();
  if (atualizacao.procurador) iniciarProcuraDeVersao(atualizacao.procurador);
  if (backupDiario) iniciarBackupDiario(backupDiario);
});

if (rede.config) {
  const { nomes, porta } = rede.config;
  void abrirNaRede(app, rede.config).then((aberta) => {
    if (aberta) console.log(`PDV na rede em https://${nomes[0]}:${porta}`);
  });
}
