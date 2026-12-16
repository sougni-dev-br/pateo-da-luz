// Gestão no aparelho pareado, sem o ERP (A1 §8.1): quem administra os cadastros do PDV digita nome e senha do PDV
// A CADA AÇÃO, como já acontece em abrir turno e conferir caixa. Não há sessão de gestão: a tela guarda nome e senha
// só em memória, e o servidor confere de novo em toda requisição (senha, ativo efetivo, "pdv-cadastros"
// administrar e a regra da rota). Os erros de senha contam no mesmo teto da pessoa e do aparelho.
// Quem só tem pdv-relatorios entra apenas nos relatórios.
// O fiscal entra (A1 (h)), com a mesma regra de rota do /pdv; ficam de fora as sessões de terminal do ERP, porque o
// aparelho tem a própria.
import { Router, type Request, type Response } from "express";

import { listarSupervisores } from "./supervisao.service.js";
import { configuracao, estado, turnosAFechar } from "./turno.service.js";
import { ErroDoPdv, type Autor } from "./pdv.erros.js";
import { leitura, registrarCaixas, registrarGestao, validarId } from "./pdv.routes.js";
import { idValido } from "./pdv.schema.js";
import { abriuOTurnoEPodeFechar, CODIGO_SEM_PERMISSOES, eu, liberaRota, permissoesConfiguradas, SEM_PERMISSOES, temPermissao } from "./pessoas.service.js";
import { conferirSenha } from "./senha.service.js";

export const CABECALHO_GESTOR = "x-pdv-gestor";
export const CABECALHO_SENHA_GESTOR = "x-pdv-gestor-senha";
const GESTOR_NECESSARIO = { code: "GESTOR_NECESSARIO", message: "Escolha o seu nome e digite a sua senha do PDV para entrar na gestão." };
/** Rotas que quem só abre o turno (permissão de criar no turno) alcança com nome e senha, sem administrar os cadastros. */
const ROTAS_DE_QUEM_ABRE = new Set(["/eu", "/estado", "/turno/abrir-pelo-atendente"]);
/** Encerrar, contar e conferir: quem abre ou confere caixa faz pelo aparelho sem administrar os cadastros. */
const ROTAS_DE_FECHAMENTO = [
  /^GET \/(eu|fechamento|turno\/[^/]+\/caixas)$/,
  /^POST \/turno\/(caixas\/[^/]+\/(entregar|conferir)|[^/]+\/encerrar)$/,
];
const SO_GESTOR = "Só quem administra os cadastros do PDV entra na gestão do aparelho.";

const cabecalho = (request: Request, nome: string) => {
  const valor = request.headers[nome];
  return typeof valor === "string" ? valor.trim() : "";
};

/**
 * Confere o gestor desta requisição. Devolve o autor, ou null depois de responder (401 sem nome e senha; 403, 423
 * ou 429 da senha; 403 sem a permissão). `conferirRota: false` dispensa a regra de rota do /pdv. A senha é conferida antes da permissão: sem ela, a resposta não diz quem
 * administra.
 */
async function autenticar(request: Request, response: Response, autorDe: (gestorId: string) => Autor, conferirRota = true): Promise<Autor | null> {
  const gestorId = cabecalho(request, CABECALHO_GESTOR);
  const senha = cabecalho(request, CABECALHO_SENHA_GESTOR);
  if (!idValido.test(gestorId) || !senha || senha.length > 6) {
    response.status(401).json(GESTOR_NECESSARIO);
    return null;
  }
  if (!(await permissoesConfiguradas())) {
    response.status(503).json({ message: SEM_PERMISSOES, code: CODIGO_SEM_PERMISSOES });
    return null;
  }
  const autor = autorDe(gestorId);
  try {
    await conferirSenha({ userId: gestorId, senha, autor });
  } catch (erro) {
    if (!(erro instanceof ErroDoPdv)) throw erro;
    response.status(erro.status).json({ code: "GESTOR_NEGADO", message: erro.message });
    return null;
  }
  // `temPermissao` já recusa quem foi desligado (no PDV ou na conta do ERP).
  // Quem só vê os relatórios entra com a própria senha, e só nas rotas deles.
  const soRelatorios = /^\/(eu$|relatorios\/)/.test(request.path);
  // Só quando a loja deixou o atendente abrir; com a regra de sempre (só o gestor), nada muda.
  const abreTurno = ROTAS_DE_QUEM_ABRE.has(request.path) && (await configuracao()).quemAbreOTurno !== "GESTOR" && (await temPermissao(gestorId, "pdv-turno", "create"));
  // Quem abriu o turno também o encerra, sem administrar os cadastros nem conferir caixa.
  const fechaOProprio = await abriuOTurnoEPodeFechar(gestorId, `/pdv${request.path}`, request.method);
  const rotaDeFechamento = ROTAS_DE_FECHAMENTO.some((r) => r.test(`${request.method} ${request.path}`))
    && ((await temPermissao(gestorId, "pdv-turno", "create")) || (await temPermissao(gestorId, "pdv-turno", "approve")));
  if (!(await temPermissao(gestorId, "pdv-cadastros", "admin")) && !abreTurno && !fechaOProprio && !rotaDeFechamento && !(soRelatorios && (await temPermissao(gestorId, "pdv-relatorios", "view")))) {
    response.status(403).json({ message: SO_GESTOR });
    return null;
  }
  // Rota fora do /pdv (a atualização da loja) não tem regra no mapa do ERP: vale o `pdv-cadastros` administrar acima.
  if (conferirRota && request.path !== "/eu" && !(rotaDeFechamento && request.path === "/fechamento") && !fechaOProprio && !(await liberaRota(gestorId, `/pdv${request.path}`, request.method))) {
    response.status(403).json({ message: "Usuario sem permissao para executar esta acao." });
    return null;
  }
  return autor;
}

const router = Router();
router.param("id", validarId);
/** Quem é o gestor e o que pode: os botões da tela de gestão usam isto, como no /pdv. */
router.get("/eu", leitura((autor) => eu(autor.userId, null)));
router.get("/estado", leitura((autor) => estado({ aparelhoId: autor.aparelhoId! }, autor.sessao?.id ?? null)));
// Para abrir o turno com liberação do dia anterior: quem autoriza é outra pessoa, com a própria senha.
router.get("/supervisores", leitura((autor) => listarSupervisores(autor.userId)));
// Quais turnos ainda têm caixa a fechar; nada além dos identificadores.
router.get("/fechamento", leitura(() => turnosAFechar()));
registrarGestao(router);
registrarCaixas(router);

export const gestaoDoAparelho = { autenticar, router };
