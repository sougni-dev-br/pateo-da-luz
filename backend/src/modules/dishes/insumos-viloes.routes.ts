import type { Router } from "express";
import { MENU_DO_DELIVERY, carregarPratosComCusto, carregarPratosDoSalaoComCusto, type PratoDoSalaoComCusto } from "./dish-custo-salao.js";
import { prisma } from "../../config/database.js";
import { DIAS_DO_VOLUME, carregarLinhasDoRadar, exigirCustos, porcoesDoMes } from "./insumos-radar.dados.js";
import { JANELA_BASE_DIAS, JANELA_RECENTE_DIAS, hojeEmSaoPaulo, somaDias } from "./insumos-radar.js";
import { carregarVendasDoDelivery, type VendasDoDelivery } from "./insumos-viloes-delivery.dados.js";
import { montarViloes, type FichaDoSalao } from "./insumos-viloes.js";

/** Quantos itens sem prato a tela lista pelo nome; o resto entra só na contagem. */
const ITENS_SEM_PRATO_LISTADOS = 8;

function montarFicha(p: PratoDoSalaoComCusto, precoVenda: number | null, porcoesNoMes: number | null): FichaDoSalao {
  return {
    dishId: p.id,
    name: p.nome,
    precoVenda,
    custoCompleto: p.custoCompleto,
    porcoesNoMes,
    itens: p.itens.map((i) => ({ productId: i.productId, name: i.nome, custoPorPorcao: i.custoPorPorcao ?? 0 })),
  };
}

async function fichasDoSalao(hoje: string): Promise<FichaDoSalao[]> {
  const [pratos, porcoes] = await Promise.all([carregarPratosDoSalaoComCusto(prisma), porcoesDoMes(hoje)]);
  return pratos.map((p) => montarFicha(p, p.precoFicha, porcoes.get(p.id) ?? null));
}

/** No delivery o preço é o que entra no caixa por unidade vendida (pedido da 99 × razão líquida da loja). */
async function fichasDoDelivery(hoje: string) {
  const [pratos, vendas] = await Promise.all([carregarPratosComCusto(prisma, MENU_DO_DELIVERY), carregarVendasDoDelivery(hoje)]);
  const fichas = pratos.map((p) => {
    const venda = vendas.porPrato.get(p.id);
    return montarFicha(p, venda?.precoRecebido ?? null, venda?.unidades ?? null);
  });
  return { fichas, delivery: resumoDoDelivery(vendas, new Set(pratos.map((p) => p.id))) };
}

function resumoDoDelivery(vendas: VendasDoDelivery, comFichaNoDelivery: ReadonlySet<string>) {
  let unidadesSemFicha = 0;
  for (const [dishId, volume] of vendas.porPrato) if (!comFichaNoDelivery.has(dishId)) unidadesSemFicha += volume.unidades;
  return {
    pedidosNoPeriodo: vendas.pedidosNoPeriodo,
    pedidosComItens: vendas.pedidosComItens,
    unidadesVendidas: vendas.unidadesVendidas,
    unidadesSemPrato: vendas.itensSemPrato.reduce((s, i) => s + i.quantity, 0),
    unidadesSemFicha,
    unidadesComPrecoDoCardapio: vendas.unidadesComPrecoDoCardapio,
    itensSemPrato: vendas.itensSemPrato.slice(0, ITENS_SEM_PRATO_LISTADOS),
    razaoLiquida: vendas.razaoLiquida,
  };
}

/**
 * Vilões: o preço de compra (radar) cruzado com as fichas técnicas e as vendas, do salão (Agile PDV) ou do delivery
 * (itens dos pedidos da 99; `?canal=delivery`). Mesma permissão do radar: mostra custo de compra.
 */
export function registrarRotaDeViloes(router: Router) {
  router.get("/insumos/viloes", async (request, response) => {
    if (!(await exigirCustos(request, response))) return;
    const canal = request.query.canal === "delivery" ? "delivery" : "salao";
    const hoje = hojeEmSaoPaulo();
    const [lido, linhas] = await Promise.all([
      canal === "delivery" ? fichasDoDelivery(hoje) : fichasDoSalao(hoje).then((fichas) => ({ fichas, delivery: null })),
      carregarLinhasDoRadar(hoje),
    ]);
    // Os dois períodos vão junto: a tela diz de onde vêm as vendas e a comparação de preços.
    response.json({
      canal,
      hoje,
      periodoDoVolume: { de: somaDias(hoje, -DIAS_DO_VOLUME), ate: somaDias(hoje, -1), dias: DIAS_DO_VOLUME },
      periodoDoRadar: {
        recente: { de: somaDias(hoje, -JANELA_RECENTE_DIAS + 1), ate: hoje },
        base: { de: somaDias(hoje, -JANELA_BASE_DIAS), ate: somaDias(hoje, -JANELA_RECENTE_DIAS) },
      },
      ...(lido.delivery ? { delivery: lido.delivery } : {}),
      ...montarViloes(lido.fichas, linhas),
    });
  });
}
