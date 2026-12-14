// Liga as peças da atualização no programa da loja: configuração do ambiente, procura agendada e rotas.
import { execFile } from "node:child_process";
import { mkdirSync } from "node:fs";
import { win32 } from "node:path";

import type { NextFunction, Request, Response } from "express";

import { autorDoAparelho } from "../identificacao.service.js";
import { exigirAparelho, origemDe, type ComAparelho } from "../pdv.acesso.js";
import { gestaoDoAparelho } from "../pdv.gestao.js";
import { VERSAO_DO_PDV } from "../loja/versao.js";
import { CHAVE_PUBLICA_DO_PDV } from "./chave-publica.js";
import { configDaAtualizacao } from "./config.js";
import { espacoLivreEm, espacoNecessarioParaAtualizar, lerCondicoesDaLoja } from "./condicoes-da-loja.js";
import { criarProcurador, type Procurador } from "./procurador.js";
import { criarRede } from "./rede.js";
import { rotasDeAtualizacao } from "./rotas.js";

/** Ao ligar, a cada 6 horas e no botão (plano §3). */
export const INTERVALO_DA_PROCURA_MS = 6 * 60 * 60_000;
/** A loja acabou de ligar: a internet e o banco ainda estão subindo. */
const ATRASO_DA_PRIMEIRA_PROCURA_MS = 60_000;

/** Quem é o gestor: nome e senha do PDV a cada chamada, como em toda a gestão do aparelho. */
export async function exigirGestor(request: Request, response: Response, next: NextFunction) {
  const req = request as ComAparelho;
  const autor = await gestaoDoAparelho.autenticar(request, response, (gestorId) => autorDoAparelho(req.aparelho!, origemDe(request), gestorId), false);
  if (autor) next();
}

export function iniciarProcuraDeVersao(procurador: Procurador, intervaloMs = INTERVALO_DA_PROCURA_MS, atrasoMs = ATRASO_DA_PRIMEIRA_PROCURA_MS) {
  const procurar = () => { procurador.procurar().catch((erro) => console.error("Procura de atualização", erro)); };
  setTimeout(procurar, atrasoMs).unref();
  setInterval(procurar, intervaloMs).unref();
}

const NOME_DA_TAREFA = /^[A-Za-z0-9][A-Za-z0-9_. \\-]{0,99}$/;

/** Chama a tarefa agendada que roda o atualizador (instalada pelo U6). Null: ainda não há tarefa configurada. */
export function dispararAtualizador(env: Record<string, string | undefined>): (() => Promise<void>) | null {
  const tarefa = env.PDV_ATUALIZADOR_TAREFA?.trim();
  if (!tarefa || !NOME_DA_TAREFA.test(tarefa)) return null;
  const schtasks = win32.join(env.SystemRoot ?? "C:\\Windows", "System32", "schtasks.exe");
  return () => new Promise((resolver, rejeitar) => {
    execFile(schtasks, ["/Run", "/TN", tarefa], { windowsHide: true, timeout: 30_000 }, (erro) => (erro ? rejeitar(erro) : resolver()));
  });
}

export function criarServicoDeAtualizacao(env: Record<string, string | undefined> = process.env) {
  const { config, problema } = configDaAtualizacao(env);
  if (problema) console.warn(`Atualização do PDV desligada: ${problema}`);
  if (config) mkdirSync(config.pasta, { recursive: true });
  const procurador = config
    ? criarProcurador({ config, versaoInstalada: VERSAO_DO_PDV, chavePublica: CHAVE_PUBLICA_DO_PDV, rede: criarRede(), agora: () => new Date(), espacoLivre: espacoLivreEm, espacoNecessario: espacoNecessarioParaAtualizar })
    : null;
  const disparar = dispararAtualizador(env);
  const rotas = rotasDeAtualizacao({
    procurador,
    problemaDaConfiguracao: problema,
    versaoInstalada: VERSAO_DO_PDV,
    canal: config?.canal ?? null,
    condicoes: (estado) => lerCondicoesDaLoja(config!.pasta, estado.disponivel!.tamanho),
    exigirAparelho,
    exigirGestor,
    aplicacao: config && disparar ? { pasta: config.pasta, disparar } : null,
  });
  return { rotas, procurador };
}
