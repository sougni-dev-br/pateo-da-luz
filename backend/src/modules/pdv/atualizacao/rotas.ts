// As rotas da atualização na loja: um aviso para quem opera, o painel do gestor e o pedido de atualizar. A rota NÃO troca
// nada: ela confere as condições, deixa o pedido na pasta das atualizações e dispara o atualizador, que é um programa à
// parte (plano §4.3) e confere tudo de novo por conta própria.
import { Router, type RequestHandler } from "express";

import { apagarPedido, dispensarResultado, gravarPedido, lerPedido, lerResultado, resultadoDispensado, trocaExiste, type Resultado } from "./atualizador/arquivos.js";
import type { Condicoes } from "./condicoes.js";
import type { EstadoDaAtualizacao, Procurador } from "./procurador.js";

type Dependencias = {
  /** Null: atualização desligada (sem endereço) ou mal configurada. */
  procurador: Procurador | null;
  problemaDaConfiguracao: string | null;
  versaoInstalada: string;
  canal: string | null;
  condicoes: (estado: EstadoDaAtualizacao) => Promise<Condicoes>;
  exigirAparelho: RequestHandler;
  exigirGestor: RequestHandler;
  /** Null: esta loja não tem atualizador instalado, e o botão não faz nada. */
  aplicacao?: { pasta: string; disparar: () => Promise<void>; agora?: () => Date } | null;
};

const VAZIO: EstadoDaAtualizacao = { ultimaProcura: null, ultimoErro: null, disponivel: null };

export function rotasDeAtualizacao(d: Dependencias): Router {
  const router = Router();
  router.use(d.exigirAparelho);

  const estado = async () => (d.procurador ? d.procurador.estado() : VAZIO);

  /** Para o caixa e o salão: só se há, e se tem prazo. Sem condição, sem botão, sem o texto do que mudou. */
  router.get("/aviso", async (_request, response) => {
    const { disponivel } = await estado();
    response.json({ disponivel: Boolean(disponivel), versao: disponivel?.versao ?? null, obrigatoriaAte: disponivel?.obrigatoriaAte ?? null });
  });

  const resultadoGravado = async (): Promise<Resultado | null> => {
    if (!d.aplicacao) return null;
    const resultado = await lerResultado(d.aplicacao.pasta).catch(() => null);
    return resultado && !(await resultadoDispensado(d.aplicacao.pasta, resultado)) ? resultado : null;
  };

  const painel = async (lido: EstadoDaAtualizacao) => ({
    aplicacaoLigada: Boolean(d.aplicacao),
    emAndamento: d.aplicacao ? await trocaExiste(d.aplicacao.pasta) || Boolean(await lerPedido(d.aplicacao.pasta).catch(() => true)) : false,
    resultado: await resultadoGravado(),
    ativa: Boolean(d.procurador),
    problema: d.problemaDaConfiguracao,
    versaoInstalada: d.versaoInstalada,
    canal: d.canal,
    ...lido,
    condicoes: lido.disponivel ? await d.condicoes(lido) : null,
  });

  router.get("/", d.exigirGestor, async (_request, response) => {
    response.json(await painel(await estado()));
  });

  router.post("/procurar", d.exigirGestor, async (_request, response) => {
    if (!d.procurador) {
      response.status(409).json({ message: d.problemaDaConfiguracao ?? "A atualização não está configurada nesta loja." });
      return;
    }
    response.json(await painel(await d.procurador.procurar()));
  });

  router.post("/aplicar", d.exigirGestor, async (request, response) => {
    const aplicacao = d.aplicacao;
    if (!aplicacao) {
      response.status(409).json({ message: "Esta loja ainda não tem o atualizador instalado: peça a quem instalou o PDV." });
      return;
    }
    const { disponivel } = await estado();
    if (!disponivel) {
      response.status(409).json({ message: "Não há atualização baixada e conferida para aplicar." });
      return;
    }
    // O gestor viu uma versão; se outra chegou depois, ele precisa ver e decidir de novo.
    if (request.body?.versao !== disponivel.versao) {
      response.status(409).json({ message: "A versão disponível mudou. Confira o que mudou e toque de novo." });
      return;
    }
    const condicoes = await d.condicoes({ ultimaProcura: null, ultimoErro: null, disponivel });
    if (!condicoes.pode) {
      response.status(409).json({ message: condicoes.itens.filter((i) => !i.ok).map((i) => i.texto).join(" ") });
      return;
    }
    if ((await trocaExiste(aplicacao.pasta)) || (await lerPedido(aplicacao.pasta).catch(() => true))) {
      response.status(409).json({ message: "Já há uma atualização em andamento." });
      return;
    }
    try {
      await gravarPedido(aplicacao.pasta, { versao: disponivel.versao, pedidoEm: (aplicacao.agora?.() ?? new Date()).toISOString() });
    } catch {
      response.status(409).json({ message: "Já há uma atualização em andamento." });
      return;
    }
    try {
      await aplicacao.disparar();
    } catch (erro) {
      console.error("Não foi possível chamar o atualizador", erro instanceof Error ? erro.message : erro);
      await apagarPedido(aplicacao.pasta);
      response.status(502).json({ message: "Não foi possível chamar o atualizador. Chame quem instalou o PDV." });
      return;
    }
    response.status(202).json({ ok: true });
  });

  /** O gestor leu o resultado da última atualização. */
  router.post("/resultado/dispensar", d.exigirGestor, async (_request, response) => {
    const resultado = d.aplicacao ? await lerResultado(d.aplicacao.pasta).catch(() => null) : null;
    if (d.aplicacao && resultado) await dispensarResultado(d.aplicacao.pasta, resultado.em);
    response.json({ ok: true });
  });

  return router;
}
