// As rotas da atualização na loja: um aviso para quem opera e o painel do gestor. Nada aqui aplica a atualização
// (isso é o atualizador, PR U5): só mostra o que há e se as condições estão em ordem.
import { Router, type RequestHandler } from "express";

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

  const painel = async (lido: EstadoDaAtualizacao) => ({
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

  return router;
}
