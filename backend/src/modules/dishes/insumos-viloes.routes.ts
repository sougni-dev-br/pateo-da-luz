import type { Router } from "express";
import { carregarPratosDoSalaoComCusto } from "./dish-custo-salao.js";
import { prisma } from "../../config/database.js";
import { DIAS_DO_VOLUME, carregarLinhasDoRadar, exigirCustos, porcoesDoMes } from "./insumos-radar.dados.js";
import { JANELA_BASE_DIAS, JANELA_RECENTE_DIAS, hojeEmSaoPaulo, somaDias } from "./insumos-radar.js";
import { montarViloes, type FichaDoSalao } from "./insumos-viloes.js";

/**
 * Vilões do salão: o preço de compra (radar) cruzado com as fichas técnicas e as vendas do Agile PDV.
 * Mesma permissão do radar: mostra custo de compra.
 */
export function registrarRotaDeViloes(router: Router) {
  router.get("/insumos/viloes", async (request, response) => {
    if (!(await exigirCustos(request, response))) return;
    const hoje = hojeEmSaoPaulo();
    const [pratos, linhas, porcoes] = await Promise.all([
      carregarPratosDoSalaoComCusto(prisma),
      carregarLinhasDoRadar(hoje),
      porcoesDoMes(hoje),
    ]);
    const fichas: FichaDoSalao[] = pratos.map((p) => ({
      dishId: p.id,
      name: p.nome,
      precoVenda: p.precoFicha,
      custoCompleto: p.custoCompleto,
      porcoesNoMes: porcoes.get(p.id) ?? null,
      itens: p.itens.map((i) => ({ productId: i.productId, name: i.nome, custoPorPorcao: i.custoPorPorcao ?? 0 })),
    }));
    // Os dois períodos vão junto: a tela diz de onde vêm as vendas e a comparação de preços.
    response.json({
      hoje,
      periodoDoVolume: { de: somaDias(hoje, -DIAS_DO_VOLUME), ate: somaDias(hoje, -1), dias: DIAS_DO_VOLUME },
      periodoDoRadar: {
        recente: { de: somaDias(hoje, -JANELA_RECENTE_DIAS + 1), ate: hoje },
        base: { de: somaDias(hoje, -JANELA_BASE_DIAS), ate: somaDias(hoje, -JANELA_RECENTE_DIAS) },
      },
      ...montarViloes(fichas, linhas),
    });
  });
}
