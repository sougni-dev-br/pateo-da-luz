// A troca de versão (plano §4.3 e §4.4): confere, abre o pacote, para o serviço, faz o backup, aplica as migrations,
// aponta para a versão nova, liga e confere a saúde. Qualquer falha volta para a versão anterior, restaurando o banco só
// se nada foi vendido depois do backup. O programa em si nunca é tocado: cada versão tem a sua pasta.
//
// Tudo o que mexe no computador entra por `Ambiente`, para a troca poder ser testada com falhas em cada passo.
import { createReadStream, createWriteStream } from "node:fs";
import { mkdir, rm, readFile, readdir, rename, stat } from "node:fs/promises";
import { createHash } from "node:crypto";
import { join } from "node:path";
import { pipeline } from "node:stream/promises";

import { compararVersoes } from "../versoes.js";
import { descrever } from "./descrever.js";
import { ErroDeBackup } from "../../backup/executar.js";
import { abrirManifesto, conferirSePodeInstalar, RecusaDeAtualizacao, type Manifesto } from "../manifesto.js";
import type { Condicoes } from "../condicoes.js";
import {
  adquirirBloqueio, apagarPedido, apagarTroca, pastaDeEstado, gravarPonteiro, gravarResultado, gravarTroca, lerPedido, lerPonteiro, lerTroca, PASSOS, trocaExiste,
  type Passo, type Pedido, type Resultado, type Troca,
} from "./arquivos.js";

export const VALIDADE_DO_PEDIDO_MS = 15 * 60_000;

export type Ambiente = {
  /** Onde ficam `versoes\` e `atual.json`. */
  raiz: string;
  /** PDV_ATUALIZACAO_DIR: a cópia baixada, o pedido, o resultado e o arquivo `aplicando`. */
  pasta: string;
  chavePublica: string | null;
  canal: Manifesto["canal"];
  agora: () => Date;
  /** A versão que está em uso, para o caso de ainda não existir ponteiro (primeira troca). */
  versaoInicial: string;
  /** `tamanhoDoPacote` entra na conta do espaço em disco. */
  condicoes: (tamanhoDoPacote: number) => Promise<Condicoes>;
  servico: { parar(): Promise<void>; iniciar(): Promise<void> };
  /** Faz o backup "antes-de-atualizar". `copia: "falhou"` com segundo meio configurado impede a troca. */
  backup: () => Promise<{ arquivo: string; copia: "ok" | "falhou" | "desligada" }>;
  /** Restaura o banco; recusa sozinho se algo foi vendido depois do backup. */
  restaurar: (arquivo: string) => Promise<void>;
  extrair: (pacote: string, destino: string) => Promise<unknown>;
  migrar: (pastaDaVersao: string) => Promise<void>;
  saude: (versaoEsperada: string) => Promise<void>;
  registrar: (linha: string) => void;
};

const MOTIVO_DA_INTERRUPCAO = "A atualização foi interrompida (queda de energia ou desligamento) e a loja voltou para a versão anterior.";

const depoisDe = (passo: Passo, ref: Passo) => PASSOS.indexOf(passo) >= PASSOS.indexOf(ref);
const versoes = (a: Ambiente) => join(a.raiz, "versoes");

async function versaoEmUso(a: Ambiente): Promise<string> {
  return (await lerPonteiro(a.raiz))?.versao ?? a.versaoInicial;
}

async function concluir(a: Ambiente, versao: string, resultado: Resultado["resultado"], motivo: string) {
  a.registrar(`${resultado}: ${versao}: ${motivo}`);
  await gravarResultado(a.pasta, { versao, resultado, motivo, em: a.agora().toISOString() });
}

/** Lê e confere tudo o que veio da loja, sem confiar no pedido além do número da versão. */
async function conferirPedido(a: Ambiente, emUso: string, pedido: Pedido) {
  if (a.agora().getTime() - Date.parse(pedido.pedidoEm) > VALIDADE_DO_PEDIDO_MS) throw new RecusaDeAtualizacao("O pedido de atualização venceu. Toque em Atualizar agora de novo.");
  const baixada = join(a.pasta, "baixados", pedido.versao);
  const manifesto = abrirManifesto(await readFile(join(baixada, "manifesto.json")), await readFile(join(baixada, "manifesto.json.sig"), "utf8"), a.chavePublica);
  if (manifesto.versao !== pedido.versao) throw new RecusaDeAtualizacao("O pedido não é da versão que foi baixada.");
  conferirSePodeInstalar(manifesto, { versaoInstalada: emUso, canal: a.canal });
  // A pasta dos baixados é gravável pelo programa da loja: o pacote que se confere é o que se usa, numa única leitura,
  // para uma cópia na pasta de estado (só do atualizador). Trocar o arquivo depois da conferência não adianta.
  const copia = join(pastaDeEstado(a.pasta), "em-uso", manifesto.arquivo.nome);
  await copiarConferindo(join(baixada, manifesto.arquivo.nome), copia, manifesto);
  return { manifesto, pacote: copia };
}

async function copiarConferindo(origem: string, destino: string, manifesto: Manifesto): Promise<void> {
  await rm(join(destino, ".."), { recursive: true, force: true });
  await mkdir(join(destino, ".."), { recursive: true });
  const resumo = createHash("sha256");
  let bytes = 0;
  const leitura = createReadStream(origem);
  leitura.on("data", (parte) => { resumo.update(parte); bytes += (parte as Buffer).length; if (bytes > manifesto.arquivo.tamanho) leitura.destroy(new RecusaDeAtualizacao("O tamanho do pacote não é o do manifesto.")); });
  await pipeline(leitura, createWriteStream(destino, { flags: "wx" }));
  if (bytes !== manifesto.arquivo.tamanho) throw new RecusaDeAtualizacao("O tamanho do pacote não é o do manifesto.");
  if (resumo.digest("hex") !== manifesto.arquivo.sha256) throw new RecusaDeAtualizacao("O SHA-256 do pacote não é o do manifesto.");
}

const limparCopia = (a: Ambiente) => rm(join(pastaDeEstado(a.pasta), "em-uso"), { recursive: true, force: true }).catch(() => undefined);

export async function aplicarPedido(a: Ambiente): Promise<Resultado | null> {
  if (await trocaExiste(a.pasta)) {
    await apagarPedido(a.pasta); // um pedido que chegou no meio de outra troca não fica esperando para disparar sozinho depois
    return null; // quem trata é a recuperação
  }
  const emUso = await versaoEmUso(a);
  let pedido: Pedido | null;
  try {
    pedido = await lerPedido(a.pasta);
  } catch {
    await apagarPedido(a.pasta);
    await concluir(a, emUso, "recusada", "O pedido de atualização estava ilegível. Toque em Atualizar agora de novo.");
    return lerResultadoGravado(a);
  }
  if (!pedido) return null;
  await apagarPedido(a.pasta); // um pedido vale uma vez
  let achado: Awaited<ReturnType<typeof conferirPedido>>;
  try {
    achado = await conferirPedido(a, emUso, pedido);
  } catch (erro) {
    const versao = pedido.versao;
    const motivo = erro instanceof RecusaDeAtualizacao ? erro.message : "Não foi possível conferir a versão baixada.";
    if (!(erro instanceof RecusaDeAtualizacao)) a.registrar(`erro ao conferir: ${descrever(erro)}`);
    await limparCopia(a);
    await concluir(a, versao, "recusada", motivo);
    return lerResultadoGravado(a);
  }
  const { manifesto, pacote } = achado;

  const condicoes = await a.condicoes(manifesto.arquivo.tamanho);
  if (!condicoes.pode) {
    await limparCopia(a); // a cópia do pacote (dezenas de MB) não fica parada por causa de uma recusa
    await concluir(a, manifesto.versao, "recusada", condicoes.itens.filter((i) => !i.ok).map((i) => i.texto).join(" "));
    return lerResultadoGravado(a);
  }

  const troca: Troca = { versaoDe: emUso, versaoPara: manifesto.versao, passo: "iniciado", iniciadoEm: a.agora().toISOString(), backup: null };
  await gravarTroca(a.pasta, troca);
  const andar = async (passo: Passo, extra: Partial<Troca> = {}) => { Object.assign(troca, extra, { passo }); await gravarTroca(a.pasta, troca); a.registrar(`passo ${passo}`); };

  try {
    const nova = join(versoes(a), manifesto.versao);
    const provisoria = `${nova}.novo`;
    await rm(provisoria, { recursive: true, force: true });
    await a.extrair(pacote, provisoria);
    const dentro = JSON.parse(await readFile(join(provisoria, "package.json"), "utf8")) as { version?: string };
    if (dentro.version !== manifesto.versao) throw new RecusaDeAtualizacao("O pacote não é da versão que o manifesto diz.");
    await stat(join(provisoria, "dist", "loja.js"));
    await rm(nova, { recursive: true, force: true });
    await rename(provisoria, nova);
    await andar("extraido");

    await a.servico.parar();
    await andar("parado");

    const feito = await a.backup();
    // Sem backup, e sem a cópia que a loja configurou, a troca não começa (plano §4.6).
    if (feito.copia === "falhou") throw new RecusaDeAtualizacao("O backup foi feito, mas a cópia no segundo meio falhou.");
    await andar("backup", { backup: feito.arquivo });

    await andar("migrando");
    await a.migrar(nova);
    await andar("migrado");

    await gravarPonteiro(a.raiz, { versao: manifesto.versao, anterior: emUso, trocadoEm: a.agora().toISOString() });
    await andar("apontado");

    await andar("ligando");
    await a.servico.iniciar();
    await a.saude(manifesto.versao);
  } catch (erro) {
    a.registrar(`falha no passo ${troca.passo}: ${descrever(erro)}`);
    return voltar(a, troca, erro instanceof RecusaDeAtualizacao ? erro.message : MENSAGEM_POR_PASSO[troca.passo]);
  }

  await apagarTroca(a.pasta);
  await limparCopia(a);
  await concluir(a, manifesto.versao, "atualizada", `A loja está na versão ${manifesto.versao}.`);
  await limparAntigas(a, manifesto.versao, emUso).catch((erro) => a.registrar(`limpeza das versões antigas: ${String(erro)}`));
  // O pacote em `baixados` fica: o programa o apaga na próxima procura. O SYSTEM não apaga nada em pasta que ele escreve.
  return lerResultadoGravado(a);
}

const MENSAGEM_POR_PASSO: Record<Passo, string> = {
  iniciado: "Não foi possível abrir o pacote da versão nova.",
  extraido: "Não foi possível parar o PDV para a troca.",
  parado: "O backup do banco falhou (confira se os programas do PostgreSQL da loja estão instalados e apontados em PDV_PG_BIN, na mesma versão do banco).",
  backup: "As migrations do banco não puderam começar.",
  migrando: "As migrations do banco falharam.",
  migrado: "Não foi possível apontar para a versão nova.",
  apontado: "Não foi possível ligar a versão nova.",
  ligando: "A versão nova não ficou saudável depois de ligada.",
};

async function lerResultadoGravado(a: Ambiente) {
  const { lerResultado } = await import("./arquivos.js");
  return lerResultado(a.pasta);
}

/** Volta para a versão em que a loja estava. Devolve o resultado gravado. */
async function voltar(a: Ambiente, troca: Troca, motivo: string): Promise<Resultado | null> {
  const avisos: string[] = [];
  const tentar = async (descricao: string, passo: () => Promise<unknown>) => {
    try { await passo(); } catch (erro) {
      a.registrar(`${descricao}: ${descrever(erro)}`);
      avisos.push(descricao);
    }
  };
  await tentar("parar o serviço", () => a.servico.parar());
  await tentar("apontar de volta para a versão anterior", async () => {
    const atual = await lerPonteiro(a.raiz);
    // Só aponta para onde há programa de verdade: um registro de troca adulterado não pode deixar a loja sem versão.
    if (atual && atual.versao !== troca.versaoDe) {
      if (!(await versaoInstalada(a, troca.versaoDe))) throw new Error(`a versão ${troca.versaoDe} não está instalada`);
      await gravarPonteiro(a.raiz, { versao: troca.versaoDe, anterior: null, trocadoEm: a.agora().toISOString() });
    }
  });
  let banco = "";
  if (troca.backup && depoisDe(troca.passo, "migrando")) {
    try {
      await a.restaurar(troca.backup);
      banco = " O banco voltou ao estado de antes da atualização.";
    } catch (erro) {
      // Algo foi vendido depois do backup: restaurar apagaria. Volta só o programa (as migrations só acrescentam).
      a.registrar(`o banco não foi restaurado: ${descrever(erro)}`);
      banco = erro instanceof ErroDeBackup ? ` O banco não foi restaurado, só o programa voltou: ${erro.message}` : " O banco não foi restaurado, só o programa voltou.";
    }
  }
  await tentar("ligar a versão anterior", () => a.servico.iniciar());
  await tentar("conferir a versão anterior", () => a.saude(troca.versaoDe));
  // Nunca apaga a versão que o ponteiro ou o registro dizem estar em uso.
  const emUsoAgora = (await lerPonteiro(a.raiz).catch(() => null))?.versao ?? troca.versaoDe;
  if (troca.versaoPara !== troca.versaoDe && troca.versaoPara !== emUsoAgora) {
    await tentar("remover a versão incompleta", () => rm(join(versoes(a), troca.versaoPara), { recursive: true, force: true }));
  }
  await tentar("remover a pasta provisória", () => rm(join(versoes(a), `${troca.versaoPara}.novo`), { recursive: true, force: true }));
  const sufixo = avisos.length > 0 ? ` Atenção: não foi possível ${avisos.join("; ")}. Chame quem instalou o PDV.` : "";
  await apagarTroca(a.pasta);
  await limparCopia(a);
  await concluir(a, troca.versaoPara, avisos.length > 0 ? "falhou" : "voltou", `${motivo} A loja voltou para a versão ${troca.versaoDe}.${banco}${sufixo}`);
  return lerResultadoGravado(a);
}

/** Ao ligar o atualizador: se uma troca ficou pela metade, termina ou desfaz. */
export async function recuperarTroca(a: Ambiente): Promise<Resultado | null> {
  if (!(await trocaExiste(a.pasta))) return null;
  let troca: Troca | null = null;
  try {
    troca = await lerTroca(a.pasta);
  } catch {
    a.registrar("o registro da troca está ilegível");
  }
  // Uma troca que não vai para uma versão posterior não é uma troca que este atualizador começou.
  if (troca && compararVersoes(troca.versaoPara, troca.versaoDe) <= 0) {
    a.registrar("o registro da troca não faz sentido (a versão de destino não é posterior)");
    troca = null;
  }
  if (!troca) {
    // Sem saber em que passo parou, a única coisa segura é conferir o que está ligado e seguir com o ponteiro.
    const emUso = await versaoEmUso(a);
    troca = { versaoDe: emUso, versaoPara: emUso, passo: "iniciado", iniciadoEm: a.agora().toISOString(), backup: null };
    await apagarTroca(a.pasta);
    return voltarSemRegistro(a, troca);
  }
  // A queda foi depois de apontar e ligar: se a versão nova está de pé, a troca deu certo.
  if (depoisDe(troca.passo, "apontado")) {
    try {
      await a.servico.iniciar();
      await a.saude(troca.versaoPara);
      await apagarTroca(a.pasta);
      await limparCopia(a);
      await concluir(a, troca.versaoPara, "atualizada", `A loja está na versão ${troca.versaoPara}.`);
      await limparAntigas(a, troca.versaoPara, troca.versaoDe).catch((erro) => a.registrar(`limpeza das versões antigas: ${String(erro)}`));
      return lerResultadoGravado(a);
    } catch (erro) {
      a.registrar(`a versão nova não subiu depois da interrupção: ${descrever(erro)}`);
    }
  }
  return voltar(a, troca, MOTIVO_DA_INTERRUPCAO);
}

/** Sem saber em que passo parou: para tudo, liga o que o ponteiro aponta e só diz que deu certo se essa versão responde. */
async function voltarSemRegistro(a: Ambiente, troca: Troca) {
  let problema = "";
  try {
    await a.servico.parar();
    await a.servico.iniciar();
    await a.saude(troca.versaoDe);
  } catch (erro) {
    a.registrar(`a versão em uso não ficou saudável: ${descrever(erro)}`);
    problema = " Atenção: a versão em uso não respondeu. Chame quem instalou o PDV.";
  }
  await limparCopia(a);
  await concluir(a, troca.versaoDe, problema ? "falhou" : "voltou", `${MOTIVO_DA_INTERRUPCAO}${problema}`);
  return lerResultadoGravado(a);
}

/** O atualizador roda um por vez: quem chega com outro em andamento sai sem tocar em nada. */
export async function comBloqueio<T>(a: Ambiente, fazer: () => Promise<T>): Promise<T | null> {
  const soltar = await adquirirBloqueio(a.pasta, a.agora());
  if (!soltar) {
    a.registrar("já há um atualizador rodando; este sai sem fazer nada");
    return null;
  }
  try {
    return await fazer();
  } finally {
    await soltar();
  }
}

async function versaoInstalada(a: Ambiente, versao: string) {
  return stat(join(versoes(a), versao, "dist", "loja.js")).then(() => true, () => false);
}

async function limparAntigas(a: Ambiente, nova: string, anterior: string) {
  const existentes = (await readdir(versoes(a))).filter((n) => /^\d+\.\d+\.\d+$/.test(n));
  // Ficam a em uso e a anterior: dá para voltar sem baixar nada.
  const manter = new Set([nova, anterior]);
  for (const nome of existentes) if (!manter.has(nome)) await rm(join(versoes(a), nome), { recursive: true, force: true });
}
