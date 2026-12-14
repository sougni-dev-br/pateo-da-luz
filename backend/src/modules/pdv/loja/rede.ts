// O HTTPS da loja (A3, PR (g), plano §3.5): caixa, tablet e celular falam com o servidor pela rede local, sempre com
// conexão segura. O programa continua atendendo o próprio computador em HTTP (saúde, atualizador, navegador local);
// a rede só abre quando há nome e certificado, e nada aqui derruba a venda: sem certificado, fica só o computador.
import { createPrivateKey, X509Certificate } from "node:crypto";
import { readFileSync } from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import { createServer, type Server } from "node:https";
import { join } from "node:path";

export type ConfigDaRede = { nomes: string[]; porta: number; certificado: string; chave: string };
export type LeituraDaRede = { config: ConfigDaRede | null; problema: string | null };

export const PORTA_HTTPS_PADRAO = 3443;
const DIAS_DE_AVISO = 20;
const UM_DIA_MS = 24 * 60 * 60_000;
const INTERVALO_DA_RELEITURA_MS = 60 * 60_000;
const NOME = /^[a-z0-9]([a-z0-9-]{0,62})(\.[a-z0-9]([a-z0-9-]{0,62}))*$/;

type Ambiente = Record<string, string | undefined>;

export function configDaRede(env: Ambiente): LeituraDaRede {
  const nomes = (env.PDV_HTTPS_NOME ?? "").split(",").map((n) => n.trim().toLowerCase()).filter(Boolean);
  if (nomes.length === 0) return { config: null, problema: null };
  const recusar = (problema: string): LeituraDaRede => ({ config: null, problema });
  if (nomes.some((n) => !NOME.test(n))) return recusar("PDV_HTTPS_NOME aceita só o nome na rede (ex.: loja.exemplo.com.br), sem https:// nem porta.");
  const porta = Number(env.PDV_HTTPS_PORTA?.trim() || PORTA_HTTPS_PADRAO);
  if (!Number.isInteger(porta) || porta < 1 || porta > 65535) return recusar("PDV_HTTPS_PORTA precisa ser um número de porta.");
  const instalacao = env.PDV_INSTALACAO_DIR?.trim();
  const certificado = env.PDV_HTTPS_CERT?.trim() || (instalacao ? join(instalacao, "certificado", "certificado.pem") : "");
  const chave = env.PDV_HTTPS_CHAVE?.trim() || (instalacao ? join(instalacao, "certificado", "chave.pem") : "");
  if (!certificado || !chave) return recusar("Defina PDV_HTTPS_CERT e PDV_HTTPS_CHAVE com os arquivos do certificado.");
  return { config: { nomes, porta, certificado, chave }, problema: null };
}

/** Só atende quem chegou pelo nome da loja: uma página de fora que aponte o nome dela para cá é recusada. */
export function hostPermitido(host: string | undefined, nomes: string[], porta: number): boolean {
  const [nome, informada, ...sobra] = (host ?? "").toLowerCase().split(":");
  if (sobra.length > 0 || !nomes.includes(nome)) return false;
  return Number(informada ?? 443) === porta;
}

export type Certificado = { cert: string; key: string; validoAte: Date; avisos: string[] };

/** Lê e confere o par. Arquivo ilegível ou chave de outro certificado é erro; vencimento e nome são só aviso. */
export function lerCertificado(config: ConfigDaRede, agora = new Date()): Certificado {
  const cert = readFileSync(config.certificado, "utf8");
  const key = readFileSync(config.chave, "utf8");
  const x509 = new X509Certificate(cert);
  if (!x509.checkPrivateKey(createPrivateKey(key))) throw new Error("A chave privada não é a deste certificado.");
  const validoAte = new Date(x509.validTo);
  const dias = Math.floor((validoAte.getTime() - agora.getTime()) / UM_DIA_MS);
  const avisos: string[] = [];
  if (dias < 0) avisos.push("O certificado HTTPS venceu: os aparelhos vão recusar a loja. Renove.");
  else if (dias <= DIAS_DE_AVISO) avisos.push(`O certificado HTTPS vence em ${dias} dias. Renove.`);
  for (const nome of config.nomes) if (!x509.checkHost(nome)) avisos.push(`O certificado HTTPS não vale para ${nome}.`);
  return { cert, key, validoAte, avisos };
}

type Atender = (request: IncomingMessage, response: ServerResponse) => void;
type Opcoes = { registrar?: (linha: string) => void; endereco?: string };

export type Rede = { servidor: Server; reler: () => void; fechar: () => void };

const motivo = (erro: unknown) => (erro instanceof Error ? erro.message : String(erro));

export function abrirNaRede(app: Atender, config: ConfigDaRede, { registrar = console.warn, endereco = "0.0.0.0" }: Opcoes = {}): Promise<Rede | null> {
  let atual: Certificado;
  try {
    atual = lerCertificado(config);
  } catch (erro) {
    registrar(`PDV na rede desligado (só o próprio computador): certificado HTTPS: ${motivo(erro)}`);
    return Promise.resolve(null);
  }
  atual.avisos.forEach(registrar);

  let porta = config.porta;
  const servidor = createServer({ cert: atual.cert, key: atual.key, minVersion: "TLSv1.2" }, (request, response) => {
    if (hostPermitido(request.headers.host, config.nomes, porta)) return app(request, response);
    response.writeHead(421, { "Content-Type": "application/json; charset=utf-8" });
    response.end(JSON.stringify({ message: "Abra o PDV pelo nome da loja." }));
  });

  /** A renovação troca os arquivos; o programa passa a usar o novo sem reiniciar. */
  const reler = () => {
    try {
      const novo = lerCertificado(config);
      novo.avisos.forEach(registrar);
      if (novo.cert === atual.cert && novo.key === atual.key) return;
      servidor.setSecureContext({ cert: novo.cert, key: novo.key, minVersion: "TLSv1.2" });
      atual = novo;
      registrar(`Certificado HTTPS trocado; vale até ${novo.validoAte.toISOString().slice(0, 10)}.`);
    } catch (erro) {
      registrar(`Certificado HTTPS novo ilegível, continua o certificado anterior: ${motivo(erro)}`);
    }
  };

  return new Promise((resolver) => {
    // Porta ocupada ou recusada não pode derrubar a loja.
    servidor.once("error", (erro) => {
      registrar(`PDV na rede desligado (só o próprio computador): ${motivo(erro)}`);
      resolver(null);
    });
    servidor.listen(config.porta, endereco, () => {
      const aberto = servidor.address();
      if (aberto && typeof aberto === "object") porta = aberto.port;
      servidor.on("error", (erro) => registrar(`Erro no HTTPS da loja: ${motivo(erro)}`));
      const releitura = setInterval(reler, INTERVALO_DA_RELEITURA_MS);
      releitura.unref();
      resolver({ servidor, reler, fechar: () => { clearInterval(releitura); servidor.close(); servidor.closeAllConnections(); } });
    });
  });
}
