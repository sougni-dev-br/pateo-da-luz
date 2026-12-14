// Backup do banco da loja (plano docs/pdv/PLANO_ATUALIZACAO.md §4.3 e A3 §3.6): pg_dump em formato próprio do
// PostgreSQL, conferido por leitura e por SHA-256, e copiado para um segundo meio quando houver.
import { createHash } from "node:crypto";
import { chmodSync, createReadStream } from "node:fs";
import { copyFile, mkdir, readdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { ambienteDoPg, conexaoDe, programaDoPg } from "./conexao.js";
import { ErroDeBackup, type Executar } from "./executar.js";
import { esquemaDoBackup, instanteDoNome, localDoMotivo, NOME_DO_BACKUP, type ConfigDoBackup, type InfoDoBackup, type Motivo } from "./tipos.js";

export type Dependencias = {
  config: ConfigDoBackup;
  databaseUrl: string;
  versaoDoPrograma: string;
  executar: Executar;
  agora: () => Date;
  /** Espaço livre na pasta dos backups e tamanho do banco: sem folga, nem começa. */
  espacoLivre: (pasta: string) => Promise<number>;
  tamanhoDoBanco: () => Promise<number>;
  env?: NodeJS.ProcessEnv;
  /** Onde montar a restauração; sem ela, a pasta protegida ou a temporária de quem está rodando. */
  pastaTemporaria?: string;
};

export type ResultadoDoBackup = { info: InfoDoBackup; copia: "ok" | "falhou" | "desligada" };

/** O dump é menor que o banco, mas a verificação e a cópia ao lado precisam de espaço: duas vezes é folga honesta. */
const FOLGA_DO_BACKUP = 2;

const UM_MINUTO_MS = 60_000;
const carimbo = (data: Date) => data.toISOString().replace(/[-:]/g, "").replace(/\.\d+Z$/, "Z");

export async function sha256De(caminho: string): Promise<string> {
  const resumo = createHash("sha256");
  for await (const parte of createReadStream(caminho)) resumo.update(parte as Buffer);
  return resumo.digest("hex");
}

async function gravarInfo(pasta: string, info: InfoDoBackup) {
  const final = join(pasta, `${info.arquivo}.json`);
  await writeFile(`${final}.novo`, JSON.stringify(info, null, 2));
  await rename(`${final}.novo`, final);
}

/** Copia para o segundo meio e confere; falha da cópia nunca derruba o backup, mas é dita. */
async function copiarParaOSegundoMeio(origem: string, destino: string, info: InfoDoBackup): Promise<"ok" | "falhou"> {
  try {
    await mkdir(destino, { recursive: true });
    const parcial = join(destino, `${info.arquivo}.parcial`);
    await copyFile(join(origem, info.arquivo), parcial);
    if ((await sha256De(parcial)) !== info.sha256) throw new ErroDeBackup("A cópia não confere com o original.");
    await rename(parcial, join(destino, info.arquivo));
    await gravarInfo(destino, info);
    return "ok";
  } catch (erro) {
    console.warn("Backup: a cópia para o segundo meio falhou:", erro instanceof Error ? erro.message : erro);
    return "falhou";
  }
}

/**
 * O cabeçalho do dump diz de que versão do banco ele veio e com qual pg_dump foi feito. Programa mais novo que o
 * banco grava um backup que o pg_restore (e o banco) recusam na hora de restaurar: melhor descobrir agora.
 */
export function conferirVersaoDosProgramas(lista: string) {
  // No cabeçalho real há dois-pontos ("Dumped from database version: 16.15 (Debian ...)").
  const banco = /Dumped from database version:?\s*(\d+)/.exec(lista)?.[1];
  const programa = /Dumped by pg_dump version:?\s*(\d+)/.exec(lista)?.[1];
  if (!banco || !programa) throw new ErroDeBackup("Não consegui ler, no backup, as versões do PostgreSQL. Não vou seguir sem conferir.");
  if (banco !== programa) {
    throw new ErroDeBackup(`Os programas do PostgreSQL são da versão ${programa} e o banco é da versão ${banco}. Instale os programas da versão do banco e aponte PDV_PG_BIN para eles.`);
  }
}

export async function fazerBackup(motivo: Motivo, d: Dependencias): Promise<ResultadoDoBackup> {
  const conexao = conexaoDe(d.databaseUrl);
  const env = ambienteDoPg(conexao, d.env);
  const { pasta, copia } = localDoMotivo(d.config, motivo);
  await mkdir(pasta, { recursive: true });
  if ((await d.espacoLivre(pasta)) < (await d.tamanhoDoBanco()) * FOLGA_DO_BACKUP) {
    throw new ErroDeBackup("Sem espaço em disco para fazer o backup do banco.");
  }

  // O instante vale como "o banco tinha tudo até aqui": a restauração compara o movimento com ele.
  const inicio = d.agora();
  const arquivo = `shine-pdv-${carimbo(inicio)}-${motivo}.dump`;
  const parcial = join(pasta, `${arquivo}.parcial`);
  const final = join(pasta, arquivo);
  try {
    await d.executar(programaDoPg("pg_dump", d.env), ["--format=custom", "--no-owner", "--no-acl", "--file", parcial], env);
    // Se o arquivo não dá nem para listar, não é backup.
    const lista = await d.executar(programaDoPg("pg_restore", d.env), ["--list", parcial], env);
    if (!lista.trim()) throw new ErroDeBackup("O backup saiu vazio.");
    conferirVersaoDosProgramas(lista);
    const { size } = await stat(parcial);
    const sha256 = await sha256De(parcial);
    await rename(parcial, final);
    chmodSync(final, 0o444);
    const info: InfoDoBackup = { formato: 1, arquivo, criadoEm: inicio.toISOString(), motivo, versaoDoPrograma: d.versaoDoPrograma, tamanho: size, sha256 };
    await gravarInfo(pasta, info);
    return { info, copia: copia ? await copiarParaOSegundoMeio(pasta, copia, info) : "desligada" };
  } catch (erro) {
    await rm(parcial, { force: true });
    throw erro;
  }
}

/** Os backups da pasta, do mais novo para o mais velho. Informação ilegível ou sem o arquivo ao lado não conta. */
export async function listarBackups(pasta: string): Promise<InfoDoBackup[]> {
  let nomes: string[];
  try {
    nomes = await readdir(pasta);
  } catch (erro) {
    if ((erro as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw erro;
  }
  const infos: InfoDoBackup[] = [];
  for (const nome of nomes.filter((n) => n.endsWith(".dump.json"))) {
    try {
      const info = esquemaDoBackup.parse(JSON.parse(await readFile(join(pasta, nome), "utf8")));
      if (`${info.arquivo}.json` !== nome) continue;
      // O instante do manifesto tem de ser o do nome e não pode estar no futuro: ele decide o que a restauração apaga.
      const tempo = Date.parse(info.criadoEm);
      if (new Date(tempo).toISOString().slice(0, 19) !== instanteDoNome(info.arquivo).slice(0, 19) || tempo > Date.now() + UM_MINUTO_MS) continue;
      await stat(join(pasta, info.arquivo));
      infos.push(info);
    } catch {
      // Sem a informação certa ou sem o dump ao lado, não é um backup que se possa usar.
    }
  }
  return infos.sort((a, b) => b.criadoEm.localeCompare(a.criadoEm));
}

/** Os backups que podem ser usados: com pasta protegida, da pasta do programa só vale o diário. */
export async function listarTodosOsBackups(config: ConfigDoBackup): Promise<InfoDoBackup[]> {
  const comuns = await listarBackups(config.pasta);
  if (!config.protegida) return comuns;
  const protegidos = (await listarBackups(config.protegida.pasta)).filter((i) => i.motivo !== "diario");
  return [...comuns.filter((i) => i.motivo === "diario"), ...protegidos].sort((a, b) => b.criadoEm.localeCompare(a.criadoEm));
}

/** O arquivo ainda é o que foi gravado e o PostgreSQL consegue lê-lo? */
export async function conferirBackup(pasta: string, nome: string, d: Pick<Dependencias, "executar" | "databaseUrl" | "env">): Promise<InfoDoBackup> {
  if (!NOME_DO_BACKUP.test(nome)) throw new ErroDeBackup("Nome de backup inválido.");
  const info = (await listarBackups(pasta)).find((b) => b.arquivo === nome);
  if (!info) throw new ErroDeBackup("Não achei esse backup na pasta.");
  const caminho = join(pasta, nome);
  if ((await stat(caminho)).size !== info.tamanho || (await sha256De(caminho)) !== info.sha256) {
    throw new ErroDeBackup("O arquivo do backup foi alterado ou está corrompido.");
  }
  await d.executar(programaDoPg("pg_restore", d.env), ["--list", caminho], ambienteDoPg(conexaoDe(d.databaseUrl), d.env));
  return info;
}
