// Procura versão nova, baixa e confere (plano §3 e §4.2). Não instala nada: quem troca o programa é o atualizador (U5),
// que confere de novo a MESMA cópia guardada aqui.
//
// Contrato com o atualizador (U5): enquanto existir o arquivo `aplicando` dentro de `config.pasta/estado`, a procura não mexe
// em nada (não baixa, não apaga, não grava): a cópia que está sendo instalada não pode sumir no meio da troca.
import { chmodSync, existsSync } from "node:fs";
import { mkdir, readdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { z } from "zod";

import type { ConfigDaAtualizacao } from "./config.js";
import { abrirManifesto, conferirArquivo, conferirSePodeInstalar, RecusaDeAtualizacao, type Manifesto } from "./manifesto.js";
import { ErroDeRede } from "./rede.js";
import { compararVersoes, ehVersao } from "./versoes.js";

export type Rede = {
  texto(url: string, limite: number): Promise<Buffer>;
  arquivo(url: string, destino: string, limite: number): Promise<void>;
};

export type Disponivel = Pick<Manifesto, "versao" | "canal" | "publicadaEm" | "mudancas" | "obrigatoriaAte"> & { tamanho: number };
export type EstadoDaAtualizacao = { ultimaProcura: string | null; ultimoErro: string | null; disponivel: Disponivel | null };

type Dependencias = {
  config: ConfigDaAtualizacao;
  versaoInstalada: string;
  chavePublica: string | null;
  rede: Rede;
  agora: () => Date;
  espacoLivre: (pasta: string) => Promise<number>;
  /** O que precisa estar livre para baixar um pacote deste tamanho e ainda trocar de versão com backup. */
  espacoNecessario?: (tamanhoDoPacote: number) => Promise<number>;
};

/** O pacote real tem dezenas de MB; passar disso indica manifesto errado ou ataque de espaço. */
export const TAMANHO_MAXIMO_DO_PACOTE = 1024 ** 3;
export const ARQUIVO_DE_TRAVA = "aplicando";
const LIMITE_DA_ASSINATURA = 1024;
const LIMITE_DO_MANIFESTO = 512 * 1024 + 1;
const FOLGA_PADRAO_DO_DOWNLOAD = 2;
/** Um relógio da loja um pouco adiantado não pode derrubar a procura; um ano adiante, sim. */
const TOLERANCIA_DE_DATA_FUTURA_MS = 24 * 60 * 60 * 1000;

const MENSAGENS = {
  rede: "Não foi possível falar com o servidor de versões. Confira a internet da loja.",
  disco: "O disco ficou sem espaço ao guardar a atualização.",
  permissao: "O PDV não conseguiu gravar na pasta das atualizações. Chame quem instalou o PDV.",
  inesperado: "A procura de atualização falhou por um problema do próprio PDV. Chame quem instalou o PDV.",
};

function mensagemDoErro(erro: unknown): string {
  if (erro instanceof RecusaDeAtualizacao) return erro.message;
  if (erro instanceof ErroDeRede) return MENSAGENS.rede;
  const codigo = (erro as NodeJS.ErrnoException | null)?.code;
  if (codigo === "ENOSPC") return MENSAGENS.disco;
  if (codigo === "EACCES" || codigo === "EPERM" || codigo === "EBUSY" || codigo === "EROFS") return MENSAGENS.permissao;
  return MENSAGENS.inesperado;
}

const versao = z.string().refine(ehVersao);
const esquemaDoEstado = z.object({
  // A guarda contra manifesto velho é de cada canal: voltar do piloto para o estável não pode travar a loja.
  maiorPublicadaEm: z.object({ piloto: z.string().datetime().optional(), estavel: z.string().datetime().optional() }).default({}),
  ultimaProcura: z.string().datetime().nullable().default(null),
  ultimoErro: z.string().nullable().default(null),
  disponivel: z.object({
    versao, canal: z.enum(["piloto", "estavel"]), publicadaEm: z.string(), mudancas: z.array(z.string()),
    obrigatoriaAte: z.string().optional(), tamanho: z.number(),
  }).nullable().default(null),
});
type Guardado = z.infer<typeof esquemaDoEstado>;
const vazio = (): Guardado => ({ maiorPublicadaEm: {}, ultimaProcura: null, ultimoErro: null, disponivel: null });

const maisRecente = (a: string | undefined, b: string) => (a && Date.parse(a) > Date.parse(b) ? a : b);

export function criarProcurador({ config, versaoInstalada, chavePublica, rede, agora, espacoLivre, espacoNecessario }: Dependencias) {
  const arquivoDoEstado = join(config.pasta, "estado.json");
  const pastaDosBaixados = join(config.pasta, "baixados");
  const pastaDaVersao = (v: string) => join(pastaDosBaixados, v);
  const pacoteDa = (v: string) => join(pastaDaVersao(v), `shine-pdv-${v}.tar.gz`);

  /** Só "não existe" vale como estado vazio. Leitura recusada (antivírus, permissão) interrompe: gravar por cima apagaria a guarda. */
  async function ler(): Promise<Guardado> {
    let texto: string;
    try {
      texto = await readFile(arquivoDoEstado, "utf8");
    } catch (erro) {
      if ((erro as NodeJS.ErrnoException).code === "ENOENT") return vazio();
      throw erro;
    }
    try {
      return esquemaDoEstado.parse(JSON.parse(texto));
    } catch {
      // Ilegível de verdade: guarda o arquivo para quem for investigar e recomeça.
      await rename(arquivoDoEstado, `${arquivoDoEstado}.corrompido`).catch(() => undefined);
      return vazio();
    }
  }

  async function gravar(estado: Guardado) {
    await mkdir(config.pasta, { recursive: true });
    // Escreve ao lado e troca: uma queda no meio não deixa o estado pela metade.
    const temporario = `${arquivoDoEstado}.novo`;
    await writeFile(temporario, JSON.stringify(estado, null, 2));
    await rename(temporario, arquivoDoEstado);
  }

  /** O que já estava baixado só vale se o arquivo ainda está lá e a versão é posterior à instalada (logo depois da
   * troca o pacote continua na pasta, até a próxima procura). */
  const aindaBaixado = (d: Disponivel | null) => (d && compararVersoes(d.versao, versaoInstalada) > 0 && existsSync(pacoteDa(d.versao)) ? d : null);
  const publico = ({ ultimaProcura, ultimoErro, disponivel }: Guardado): EstadoDaAtualizacao => ({ ultimaProcura, ultimoErro, disponivel: aindaBaixado(disponivel) });

  /** Pacote, manifesto e assinatura guardados são exatamente os de agora? Qualquer diferença baixa de novo. */
  async function jaConferido(manifesto: Manifesto, bytes: Buffer, assinatura: string): Promise<boolean> {
    const pasta = pastaDaVersao(manifesto.versao);
    try {
      const [guardado, assinado] = await Promise.all([readFile(join(pasta, "manifesto.json")), readFile(join(pasta, "manifesto.json.sig"), "utf8")]);
      if (Buffer.compare(guardado, bytes) !== 0 || assinado !== assinatura) return false;
      await conferirArquivo(join(pasta, manifesto.arquivo.nome), manifesto);
      return true;
    } catch {
      return false;
    }
  }

  async function baixar(manifesto: Manifesto, bytes: Buffer, assinatura: string) {
    if (manifesto.arquivo.tamanho > TAMANHO_MAXIMO_DO_PACOTE) throw new RecusaDeAtualizacao("O pacote declarado é grande demais.");
    const necessario = await (espacoNecessario ?? (async (t) => t * FOLGA_PADRAO_DO_DOWNLOAD))(manifesto.arquivo.tamanho);
    if ((await espacoLivre(config.pasta)) < necessario) throw new RecusaDeAtualizacao("Sem espaço em disco para baixar a atualização com segurança.");

    // Tudo é montado ao lado e entra de uma vez: a pasta da versão ou está completa ou não existe.
    const montagem = join(pastaDosBaixados, `.montagem-${manifesto.versao}`);
    await rm(montagem, { recursive: true, force: true });
    await mkdir(montagem, { recursive: true });
    try {
      const pacote = join(montagem, manifesto.arquivo.nome);
      await rede.arquivo(`${config.base}/${manifesto.arquivo.nome}`, pacote, manifesto.arquivo.tamanho);
      await conferirArquivo(pacote, manifesto);
      // Quem aplicar confere esta cópia, com este manifesto e esta assinatura: nada é baixado de novo no meio da troca.
      await writeFile(join(montagem, "manifesto.json"), bytes);
      await writeFile(join(montagem, "manifesto.json.sig"), assinatura);
      chmodSync(pacote, 0o444);
      await rm(pastaDaVersao(manifesto.versao), { recursive: true, force: true });
      await rename(montagem, pastaDaVersao(manifesto.versao));
    } catch (erro) {
      await rm(montagem, { recursive: true, force: true });
      throw erro;
    }
  }

  async function limparOutrasVersoes(manter: string | null) {
    const existentes = existsSync(pastaDosBaixados) ? await readdir(pastaDosBaixados) : [];
    for (const nome of existentes) if (nome !== manter) await rm(join(pastaDosBaixados, nome), { recursive: true, force: true });
  }

  const resumo = (m: Manifesto): Disponivel => ({
    versao: m.versao, canal: m.canal, publicadaEm: m.publicadaEm, mudancas: m.mudancas, obrigatoriaAte: m.obrigatoriaAte, tamanho: m.arquivo.tamanho,
  });

  async function consultar(antes: Guardado, agoraEm: string): Promise<Guardado> {
    const url = `${config.base}/manifesto-${config.canal}.json`;
    const bytes = await rede.texto(url, LIMITE_DO_MANIFESTO);
    const assinatura = (await rede.texto(`${url}.sig`, LIMITE_DA_ASSINATURA)).toString("utf8");
    const manifesto = abrirManifesto(bytes, assinatura, chavePublica);

    // Data de publicação no futuro travaria a loja: tudo o que viesse depois pareceria "anterior".
    if (Date.parse(manifesto.publicadaEm) > Date.parse(agoraEm) + TOLERANCIA_DE_DATA_FUTURA_MS) {
      throw new RecusaDeAtualizacao("A data de publicação desta versão está no futuro.");
    }
    // Um manifesto autêntico, mas velho, serviria para reinstalar uma versão já retirada.
    const aceito = antes.maiorPublicadaEm[config.canal];
    if (aceito && Date.parse(manifesto.publicadaEm) < Date.parse(aceito)) {
      throw new RecusaDeAtualizacao("O manifesto oferecido é anterior ao último aceito por esta loja.");
    }
    const maiorPublicadaEm = { ...antes.maiorPublicadaEm, [config.canal]: maisRecente(aceito, manifesto.publicadaEm) };

    if (compararVersoes(manifesto.versao, versaoInstalada) <= 0) {
      // Já está na versão (ou depois dela): o que foi baixado não serve mais.
      await limparOutrasVersoes(null);
      return { ...antes, maiorPublicadaEm, ultimaProcura: agoraEm, ultimoErro: null, disponivel: null };
    }
    conferirSePodeInstalar(manifesto, { versaoInstalada, canal: config.canal });
    if (!(await jaConferido(manifesto, bytes, assinatura))) await baixar(manifesto, bytes, assinatura);
    await limparOutrasVersoes(manifesto.versao);
    return { maiorPublicadaEm, ultimaProcura: agoraEm, ultimoErro: null, disponivel: resumo(manifesto) };
  }

  async function executar(): Promise<EstadoDaAtualizacao> {
    let antes: Guardado;
    try {
      antes = await ler();
    } catch (erro) {
      console.warn("Procura de atualização: estado ilegível:", erro instanceof Error ? erro.message : erro);
      return { ultimaProcura: null, ultimoErro: mensagemDoErro(erro), disponivel: null };
    }
    if (existsSync(join(config.pasta, "estado", ARQUIVO_DE_TRAVA))) return publico(antes);

    const agoraEm = agora().toISOString();
    let depois: Guardado;
    try {
      depois = await consultar(antes, agoraEm);
    } catch (erro) {
      if (!(erro instanceof RecusaDeAtualizacao)) console.warn("Procura de atualização falhou:", erro instanceof Error ? erro.message : erro);
      // O que já estava baixado e conferido continua valendo, desde que o arquivo ainda exista.
      depois = { ...antes, ultimaProcura: agoraEm, ultimoErro: mensagemDoErro(erro), disponivel: aindaBaixado(antes.disponivel) };
    }
    try {
      await gravar(depois);
    } catch (erro) {
      console.warn("Procura de atualização: não gravou o estado:", erro instanceof Error ? erro.message : erro);
      return { ...publico(depois), ultimoErro: depois.ultimoErro ?? mensagemDoErro(erro) };
    }
    return publico(depois);
  }

  let emAndamento: Promise<EstadoDaAtualizacao> | null = null;
  return {
    /** Duas procuras ao mesmo tempo (agendada e botão) viram uma só. */
    procurar(): Promise<EstadoDaAtualizacao> {
      emAndamento ??= executar().finally(() => { emAndamento = null; });
      return emAndamento;
    },
    estado: async () => {
      try {
        return publico(await ler());
      } catch {
        return { ultimaProcura: null, ultimoErro: MENSAGENS.permissao, disponivel: null };
      }
    },
  };
}

export type Procurador = ReturnType<typeof criarProcurador>;
