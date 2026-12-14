// Itens da conta: lançar (com modificadores e observação), cancelar com PIN, transferir e marcar como enviado.
import type { PdvProdutoTipo, PdvUnidade } from "@prisma/client";

import { prisma } from "../../config/database.js";
import { ajusteJaFeito, registrarAjuste } from "./auditoria.service.js";
import { precosVigentes } from "./catalogo.service.js";
import { setorDosGrupos } from "./categorias.service.js";
import { valorBrutoDoItem } from "./calculo.js";
import { chaveDoEvento, eventoJaRegistrado, gravarUmaVez, registrarEvento } from "./evento.service.js";
import { resolverMotivo } from "./motivos.service.js";
import { conflito, invalido, naoEncontrado, type Autor } from "./pdv.erros.js";
import { buscarPedido, pagamentosAprovados, pedidoSerializado, recalcular, totaisDoPedido, travarPedidoAberto, type Tx } from "./pedido.base.js";
import { validarSupervisor, type Autorizacao } from "./supervisao.service.js";
import { ambientesDaProducao, avisarMudancaDeMesa, enfileirar, imprimirEmSegundoPlano, retirarDaComandaQueNaoSaiu, type ItemParaComanda } from "./producao/producao.service.js";
import { configuracao } from "./turno.service.js";

const UNIDADE: Record<PdvProdutoTipo, PdvUnidade> = { UNITARIO: "UN", FAIXA_HORARIO: "UN", POR_PESSOA: "PESSOA", PESO: "KG" };

export type NovoItem = { clientId: string; produtoId: string; quantidade: string; modificadorIds: string[]; observacao?: string; posicao?: number; ficha?: number };

/** A ficha só se anota em conta de mesa, com a casa usando a ficha para identificar; fora disso é ignorada. */
function fichaDoItem(
  ficha: number | undefined, comanda: { mesaId: string | null; cartao: number | null },
  config: { fichaNaMesa: string; comandaDe: number; comandaAte: number },
) {
  if (!ficha || config.fichaNaMesa !== "IDENTIFICA" || !comanda.mesaId || comanda.cartao !== null) return null;
  if (ficha < config.comandaDe || ficha > config.comandaAte) throw invalido(`As fichas vão de ${config.comandaDe} a ${config.comandaAte}.`);
  return ficha;
}

export async function lancarItens(pedidoId: string, itens: NovoItem[], autor: Autor) {
  if (new Set(itens.map((i) => i.clientId)).size !== itens.length) throw invalido("clientId repetido no mesmo envio.");
  const aImprimir = await prisma.$transaction(async (tx): Promise<string[]> => {
    const pedido = await travarPedidoAberto(tx, pedidoId);
    const jaGravados = await tx.pdvItemPedido.findMany({ where: { clientId: { in: itens.map((i) => i.clientId) } }, select: { clientId: true, pedidoId: true } });
    if (jaGravados.some((g) => g.pedidoId !== pedidoId)) throw conflito("Este lançamento já foi gravado em outra conta.");
    const novos = itens.filter((i) => !jaGravados.some((g) => g.clientId === i.clientId));
    if (novos.length === 0) return [];
    const criados: ItemParaComanda[] = [];

    const config = await configuracao(tx);
    const produtos = await tx.pdvProduto.findMany({ where: { id: { in: novos.map((i) => i.produtoId) } } });
    const opcoes = await tx.pdvModificadorOpcao.findMany({ where: { id: { in: novos.flatMap((i) => i.modificadorIds) }, ativo: true } });
    // Tabelas de preço lidas uma vez por lote, não uma vez por item.
    const precos = await precosVigentes(tx, new Date());
    const setorDoGrupo = await setorDosGrupos(tx);

    for (const item of novos) {
      const produto = produtos.find((p) => p.id === item.produtoId);
      if (!produto?.ativo) throw invalido("Produto inexistente ou inativo.");
      if (produto.esgotadoEm) throw conflito(`"${produto.nome}" está esgotado.`);
      if (produto.tipo === "PESO" && !config.vendaPorPesoAtiva) throw invalido("Venda por peso desligada na configuração do PDV.");
      if (produto.tipo !== "PESO" && !Number.isInteger(Number(item.quantidade))) throw invalido(`"${produto.nome}" é vendido por unidade: use quantidade inteira.`);
      const mods = item.modificadorIds.map((id) => {
        const opcao = opcoes.find((o) => o.id === id);
        if (!opcao || (opcao.produtoId !== produto.id && opcao.categoriaId !== produto.categoriaId)) throw invalido(`Modificador não pertence a "${produto.nome}".`);
        return opcao;
      });
      const preco = precos.get(produto.id)?.preco ?? produto.precoBase;
      const ficha = fichaDoItem(item.ficha, pedido.comanda, config);
      const criado = await tx.pdvItemPedido.create({
        data: {
          clientId: item.clientId, pedidoId, produtoId: produto.id,
          codigoVendido: produto.codigo, descricaoVendida: produto.nome, unidade: UNIDADE[produto.tipo],
          categoriaId: produto.categoriaId, setor: setorDoGrupo(produto.categoriaId),
          quantidade: item.quantidade, precoUnitario: preco,
          valorBruto: valorBrutoDoItem(item.quantidade, preco, mods.map((m) => m.precoAdicional)),
          observacao: item.observacao || null, posicao: item.posicao ?? null, ficha, lancadoPorId: autor.userId, operadorId: autor.userId,
          modificadores: { create: mods.map((m) => ({ descricao: m.descricao, precoAdicional: m.precoAdicional })) },
        },
        include: { modificadores: { select: { descricao: true } } },
      });
      criados.push(criado);
      await registrarEvento(tx, autor, {
        chave: chaveDoEvento(item.clientId), tipo: "ITEM_LANCADO", turnoId: pedido.turnoId, pedidoId, comandaId: pedido.comandaId, itemId: criado.id,
        depois: {
          codigo: produto.codigo, descricao: produto.nome, quantidade: item.quantidade, valor: criado.valorBruto.toFixed(2),
          modificadores: mods.map((m) => m.descricao), observacao: item.observacao || null,
          ...(item.posicao ? { posicao: item.posicao } : {}),
          ...(ficha ? { ficha } : {}),
        },
      });
    }
    if (pedido.comanda.status === "CONTA_PEDIDA") await tx.pdvComanda.update({ where: { id: pedido.comandaId }, data: { status: "ABERTA" } });
    await recalcular(tx, pedidoId);
    // Produção ligada: lançar é enviar. A comanda entra na fila agora e sai depois do commit.
    const fila = await enfileirar(tx, { tipo: "PRODUCAO", chave: novos[0].clientId, pedido, itens: criados, autor });
    if (fila.itensComProducao.length > 0) {
      await tx.pdvItemPedido.updateMany({ where: { id: { in: fila.itensComProducao } }, data: { enviadoProducaoEm: new Date() } });
    }
    return fila.aImprimir;
  });
  imprimirEmSegundoPlano(aImprimir);
  return pedidoSerializado(pedidoId);
}

async function itemDoPedido(tx: Tx, itemId: string) {
  const item = await tx.pdvItemPedido.findUnique({ where: { id: itemId }, select: { id: true, pedidoId: true } });
  if (!item) throw naoEncontrado("Item");
  const pedido = await travarPedidoAberto(tx, item.pedidoId);
  const completo = pedido.itens.find((i) => i.id === itemId);
  if (!completo) throw naoEncontrado("Item");
  return { pedido, item: completo };
}

export async function cancelarItem(itemId: string, dados: { clientId: string; motivo?: string; motivoId?: string; autorizacao: Autorizacao }, autor: Autor) {
  const feito = await ajusteJaFeito(prisma, dados.clientId);
  if (feito?.pedidoId) return pedidoSerializado(feito.pedidoId);
  const supervisorId = await validarSupervisor(dados.autorizacao, autor);
  const { motivo, motivoId } = await resolverMotivo("CANCELAMENTO", dados);
  let aImprimir: string[] = [];
  const pedidoId = await prisma.$transaction(async (tx) => {
    const { pedido, item } = await itemDoPedido(tx, itemId);
    if (item.status !== "ATIVO") throw conflito("Este item já foi cancelado.");
    // Comanda que ainda não saiu: o item sai dela e não é perda. Já saiu: o ambiente recebe a de cancelamento.
    const retirado = item.enviadoProducaoEm ? (await retirarDaComandaQueNaoSaiu(tx, [item.id])).has(item.id) : false;
    const foiParaProducao = Boolean(item.enviadoProducaoEm) && !retirado;
    if (foiParaProducao) {
      const ambientePorItem = await ambientesDaProducao(tx, [item.id]);
      aImprimir = (await enfileirar(tx, { tipo: "CANCELAMENTO", chave: dados.clientId, pedido, itens: [item], autor, motivo, ambientePorItem })).aImprimir;
    }
    const status = foiParaProducao ? "PERDA" : "CANCELADO";
    await tx.pdvItemPedido.update({ where: { id: itemId }, data: { status } });
    const depois = await recalcular(tx, pedido.id);
    await registrarAjuste(tx, {
      clientId: dados.clientId, tipo: "CANCELAMENTO_ITEM", pedidoId: pedido.id, itemId, turnoId: pedido.turnoId,
      motivo, motivoId, supervisorId, valorAntes: item.valorBruto, valorDepois: 0,
      detalhe: { status, descricao: item.descricaoVendida, quantidade: item.quantidade.toString(), totalDaContaDepois: depois.total.toFixed(2) },
    }, autor);
    return pedido.id;
  });
  imprimirEmSegundoPlano(aImprimir);
  return pedidoSerializado(pedidoId);
}

/**
 * Dá o item de presente (ou volta a cobrar). O item continua na conta e na nota, com desconto do próprio valor;
 * a taxa de serviço segue a regra do desconto. Dar pede supervisor acima do limite de desconto; voltar a cobrar, não.
 */
export async function marcarCortesia(
  itemId: string, dados: { clientId: string; cortesia: boolean; motivo?: string; motivoId?: string; autorizacao?: Autorizacao }, autor: Autor,
) {
  const feito = await ajusteJaFeito(prisma, dados.clientId);
  if (feito?.pedidoId) return pedidoSerializado(feito.pedidoId);
  const atual = await prisma.pdvItemPedido.findUnique({ where: { id: itemId }, select: { valorBruto: true, pedidoId: true } });
  const conta = atual && await buscarPedido(prisma, atual.pedidoId);
  if (!atual || !conta) throw naoEncontrado("Item");
  // O limite vale para a conta inteira (cortesias + desconto), senão item a item se zera a conta sem senha.
  const limite = (await configuracao()).descontoMaximoSemSupervisor;
  const acima = dados.cortesia && totaisDoPedido(conta).desconto.plus(atual.valorBruto).gt(limite);
  const supervisorId = acima ? await validarSupervisor(dados.autorizacao, autor) : null;
  const escolhido = dados.cortesia ? await resolverMotivo("CORTESIA", dados) : { motivo: "cortesia retirada", motivoId: null };
  const pedidoId = await prisma.$transaction(async (tx) => {
    const { pedido, item } = await itemDoPedido(tx, itemId);
    if (item.status !== "ATIVO") throw conflito("Item cancelado não entra como cortesia.");
    if (item.cortesia === dados.cortesia) throw conflito(dados.cortesia ? "Este item já é cortesia." : "Este item não é cortesia.");
    await tx.pdvItemPedido.update({ where: { id: itemId }, data: { cortesia: dados.cortesia } });
    const depois = await recalcular(tx, pedido.id);
    // Outra concessão entrou nesta conta enquanto esta era pedida: pede a senha (a transação desfaz).
    if (dados.cortesia && !supervisorId && depois.descontoValor.gt(limite)) throw conflito("A conta mudou. Repita a cortesia com a senha do supervisor.");
    await registrarAjuste(tx, {
      clientId: dados.clientId, tipo: "CORTESIA", pedidoId: pedido.id, itemId, turnoId: pedido.turnoId, ...escolhido, supervisorId,
      valorAntes: item.cortesia ? item.valorBruto : 0, valorDepois: dados.cortesia ? item.valorBruto : 0,
      detalhe: { descricao: item.descricaoVendida, quantidade: item.quantidade.toString(), totalDaContaDepois: depois.total.toFixed(2) },
    }, autor);
    return pedido.id;
  });
  return pedidoSerializado(pedidoId);
}

export async function transferirItem(itemId: string, dados: { clientId: string; comandaDestinoId: string; motivo: string }, autor: Autor) {
  const feito = await ajusteJaFeito(prisma, dados.clientId);
  if (feito?.pedidoId) return pedidoSerializado(feito.pedidoId);
  const destino = await prisma.pdvPedido.findFirst({ where: { comandaId: dados.comandaDestinoId, status: "ABERTO" }, select: { id: true } });
  if (!destino) throw naoEncontrado("Conta de destino aberta");
  let aImprimir: string[] = [];
  const origemId = await prisma.$transaction(async (tx) => {
    const item0 = await tx.pdvItemPedido.findUnique({ where: { id: itemId }, select: { pedidoId: true } });
    if (!item0) throw naoEncontrado("Item");
    if (item0.pedidoId === destino.id) throw invalido("O item já está nesta conta.");
    // Trava os dois pedidos sempre na mesma ordem, para duas transferências cruzadas não se travarem.
    const [primeiro, segundo] = [item0.pedidoId, destino.id].sort();
    await travarPedidoAberto(tx, primeiro);
    await travarPedidoAberto(tx, segundo);
    const { pedido, item } = await itemDoPedido(tx, itemId);
    if (item.status !== "ATIVO") throw conflito("Só item ativo pode ser transferido.");
    if (pagamentosAprovados(pedido.pagamentos).length > 0) throw conflito("A conta de origem já tem pagamento. Estorne antes de transferir itens.");
    await tx.pdvItemPedido.update({ where: { id: itemId }, data: { pedidoId: destino.id, posicao: null } });
    const paraOnde = await travarPedidoAberto(tx, destino.id);
    aImprimir = await avisarMudancaDeMesa(tx, { chave: dados.clientId, de: pedido, para: paraOnde, itens: [{ ...item, posicao: null }], autor, motivo: dados.motivo });
    await recalcular(tx, pedido.id);
    await recalcular(tx, destino.id);
    await registrarAjuste(tx, {
      clientId: dados.clientId, tipo: "TRANSFERENCIA_ITEM", pedidoId: pedido.id, itemId, turnoId: pedido.turnoId,
      motivo: dados.motivo, valorAntes: item.valorBruto, valorDepois: item.valorBruto,
      detalhe: { deComanda: pedido.comandaId, paraComanda: dados.comandaDestinoId, paraPedido: destino.id },
    }, autor);
    return pedido.id;
  });
  imprimirEmSegundoPlano(aImprimir);
  return pedidoSerializado(origemId);
}

export async function editarObservacao(itemId: string, dados: { clientId: string; observacao: string }, autor: Autor) {
  const feito = await eventoJaRegistrado(dados.clientId);
  if (feito?.pedidoId) return pedidoSerializado(feito.pedidoId);
  const pedidoId = await gravarUmaVez(chaveDoEvento(dados.clientId), () => prisma.$transaction(async (tx) => {
    const { pedido, item } = await itemDoPedido(tx, itemId);
    if (item.status !== "ATIVO") throw conflito("Item cancelado não aceita observação.");
    await tx.pdvItemPedido.update({ where: { id: itemId }, data: { observacao: dados.observacao || null } });
    await registrarEvento(tx, autor, {
      chave: chaveDoEvento(dados.clientId), tipo: "OBSERVACAO", turnoId: pedido.turnoId, pedidoId: pedido.id, itemId,
      antes: { observacao: item.observacao }, depois: { observacao: dados.observacao || null },
    });
    return pedido.id;
  }));
  const daConta = pedidoId ?? (await eventoJaRegistrado(dados.clientId))?.pedidoId;
  if (!daConta) throw conflito("Esta ação já foi registrada. Atualize a conta.");
  return pedidoSerializado(daConta);
}

/**
 * "Enviar" marca a hora. Item com produção ligada já sai ao lançar; aqui imprime só o que ficou sem sair (produto que
 * ganhou produção depois do lançamento). Item enviado e cancelado vira perda.
 */
export async function enviarParaProducao(pedidoId: string, dados: { clientId: string; itemIds: string[] }, autor: Autor) {
  if (await eventoJaRegistrado(dados.clientId)) return pedidoSerializado(pedidoId);
  let aImprimir: string[] = [];
  await gravarUmaVez(chaveDoEvento(dados.clientId), () => prisma.$transaction(async (tx) => {
    const pedido = await travarPedidoAberto(tx, pedidoId);
    const pendentes = pedido.itens.filter((i) => dados.itemIds.includes(i.id) && i.status === "ATIVO" && !i.enviadoProducaoEm);
    await tx.pdvItemPedido.updateMany({ where: { id: { in: pendentes.map((i) => i.id) } }, data: { enviadoProducaoEm: new Date() } });
    aImprimir = (await enfileirar(tx, { tipo: "PRODUCAO", chave: dados.clientId, pedido, itens: pendentes, autor })).aImprimir;
    await registrarEvento(tx, autor, {
      chave: chaveDoEvento(dados.clientId), tipo: "ENVIO_PRODUCAO", turnoId: pedido.turnoId, pedidoId, comandaId: pedido.comandaId,
      depois: { itens: pendentes.map((i) => ({ id: i.id, descricao: i.descricaoVendida, quantidade: i.quantidade.toString() })) },
    });
  }));
  imprimirEmSegundoPlano(aImprimir);
  return pedidoSerializado(pedidoId);
}

