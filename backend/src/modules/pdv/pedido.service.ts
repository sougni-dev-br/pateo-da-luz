// Ajustes da conta (desconto, taxa, acréscimo, CPF/CNPJ), pré-conta, fechamento com rateio e cancelamento.
import { prisma } from "../../config/database.js";
import { arredondar, comoTexto, dividirIgual } from "../../shared/dinheiro.js";
import { ajusteJaFeito, registrarAjuste } from "./auditoria.service.js";
import { descontoAplicado, PagamentoInvalido, ratearPorItens, situacaoDoPagamento } from "./calculo.js";
import { documentoDoConsumidor } from "./documento.js";
import { redistribuirTroco } from "./caixa.service.js";
import { resolverMotivo } from "./motivos.service.js";
import { chaveDoEvento, documentoMascarado, eventoJaRegistrado, gravarUmaVez, registrarEvento } from "./evento.service.js";
import { conflito, invalido, type Autor } from "./pdv.erros.js";
import {
  buscarPedido, itensAtivos, pagamentosAprovados, pedidoSerializado, recalcular, serializarPedido, totaisDoPedido, travarPedido, travarPedidoAberto,
} from "./pedido.base.js";
import { validarSupervisor, type Autorizacao } from "./supervisao.service.js";
import { configuracao } from "./turno.service.js";
import { emissaoLigada, enviarNotaDaConta, prepararNota } from "../fiscal/emissao/emissao.service.js";
import { registrarNaTrilha } from "./trilha.service.js";
import { ambientesDaProducao, enfileirar, imprimirEmSegundoPlano, retirarDaComandaQueNaoSaiu } from "./producao/producao.service.js";

type ComPedido = { pedidoId: string | null } | null;

/** Reenvio de um ajuste já gravado: devolve a conta como está. */
async function jaAplicado(clientId: string) {
  const feito: ComPedido = await ajusteJaFeito(prisma, clientId);
  return feito?.pedidoId ? pedidoSerializado(feito.pedidoId) : null;
}

export async function aplicarDesconto(
  pedidoId: string,
  dados: { clientId: string; tipo: "PERCENTUAL" | "VALOR" | null; valor?: string; motivo?: string; motivoId?: string; autorizacao?: Autorizacao },
  autor: Autor,
) {
  const repetido = await jaAplicado(dados.clientId);
  if (repetido) return repetido;
  const atual = await buscarPedido(prisma, pedidoId);
  if (!atual) throw invalido("Pedido inexistente.");
  const informado = dados.tipo ? { tipo: dados.tipo, valor: dados.valor ?? "0" } : null;
  const { subtotal, cortesia } = totaisDoPedido(atual);
  const previsto = descontoAplicado(subtotal.minus(cortesia), informado);
  const { motivo, motivoId } = await resolverMotivo("DESCONTO", dados);
  const config = await configuracao();
  // Acima do limite (padrão R$ 0,00: todo desconto), só com PIN de supervisor. Tirar o desconto não pede.
  // O limite é da conta: as cortesias já dadas contam junto.
  const supervisorId = previsto.gt(0) && previsto.plus(cortesia).gt(config.descontoMaximoSemSupervisor) ? await validarSupervisor(dados.autorizacao, autor) : null;

  await prisma.$transaction(async (tx) => {
    const pedido = await travarPedidoAberto(tx, pedidoId);
    const totaisAntes = totaisDoPedido(pedido);
    const antes = totaisAntes.desconto.minus(totaisAntes.cortesia);
    await tx.pdvPedido.update({
      where: { id: pedidoId },
      data: { descontoTipo: dados.tipo, descontoInformado: dados.tipo ? arredondar(dados.valor ?? "0") : null },
    });
    // O valor aprovado agora vira o teto do desconto desta conta (ver recalcular).
    const depois = await recalcular(tx, pedidoId, { descontoRecemAprovado: true });
    await registrarAjuste(tx, {
      clientId: dados.clientId, tipo: "DESCONTO", pedidoId, turnoId: pedido.turnoId, motivo, motivoId, supervisorId,
      valorAntes: antes, valorDepois: depois.descontoValor.minus(totaisAntes.cortesia), detalhe: { tipo: dados.tipo, informado: dados.valor ?? null },
    }, autor);
  });
  return pedidoSerializado(pedidoId);
}

export async function alterarTaxa(pedidoId: string, dados: { clientId: string; removida: boolean; motivo: string; autorizacao?: Autorizacao }, autor: Autor) {
  const repetido = await jaAplicado(dados.clientId);
  if (repetido) return repetido;
  // Tirar a taxa de serviço pede supervisor; devolver não.
  const supervisorId = dados.removida ? await validarSupervisor(dados.autorizacao, autor) : null;
  await prisma.$transaction(async (tx) => {
    const pedido = await travarPedidoAberto(tx, pedidoId);
    if (pedido.taxaServicoRemovida === dados.removida) throw conflito(dados.removida ? "A taxa já está removida." : "A taxa já está aplicada.");
    const antes = totaisDoPedido(pedido).taxaServico;
    await tx.pdvPedido.update({ where: { id: pedidoId }, data: { taxaServicoRemovida: dados.removida } });
    const depois = await recalcular(tx, pedidoId);
    await registrarAjuste(tx, {
      clientId: dados.clientId, tipo: "REMOCAO_TAXA_SERVICO", pedidoId, turnoId: pedido.turnoId, motivo: dados.motivo, supervisorId,
      valorAntes: antes, valorDepois: depois.taxaServicoValor, detalhe: { removida: dados.removida },
    }, autor);
  });
  return pedidoSerializado(pedidoId);
}

export async function aplicarAcrescimo(pedidoId: string, dados: { clientId: string; valor: string; motivo: string }, autor: Autor) {
  const repetido = await jaAplicado(dados.clientId);
  if (repetido) return repetido;
  await prisma.$transaction(async (tx) => {
    const pedido = await travarPedidoAberto(tx, pedidoId);
    const antes = pedido.acrescimoValor;
    await tx.pdvPedido.update({ where: { id: pedidoId }, data: { acrescimoValor: arredondar(dados.valor) } });
    await recalcular(tx, pedidoId);
    await registrarAjuste(tx, {
      clientId: dados.clientId, tipo: "ACRESCIMO", pedidoId, turnoId: pedido.turnoId, motivo: dados.motivo,
      valorAntes: antes, valorDepois: arredondar(dados.valor),
    }, autor);
  });
  return pedidoSerializado(pedidoId);
}

export async function informarConsumidor(pedidoId: string, dados: { clientId: string; documento: string | null }, autor: Autor) {
  const { documento } = dados;
  const doc = documento && documento.replace(/\D/g, "") !== "" ? documentoDoConsumidor(documento) : null;
  if (documento && documento.replace(/\D/g, "") !== "" && !doc) throw invalido("CPF ou CNPJ inválido.");
  if (await eventoJaRegistrado(dados.clientId)) return pedidoSerializado(pedidoId);
  await gravarUmaVez(chaveDoEvento(dados.clientId), () => prisma.$transaction(async (tx) => {
    const pedido = await travarPedidoAberto(tx, pedidoId);
    await tx.pdvPedido.update({ where: { id: pedidoId }, data: { consumidorDocumento: doc?.documento ?? null, consumidorTipo: doc?.tipo ?? null } });
    // A trilha guarda só o tipo e os dois últimos dígitos, nunca o documento inteiro.
    await registrarEvento(tx, autor, {
      chave: chaveDoEvento(dados.clientId), tipo: "CONSUMIDOR", turnoId: pedido.turnoId, pedidoId,
      antes: documentoMascarado(pedido.consumidorDocumento, pedido.consumidorTipo) ?? undefined,
      depois: documentoMascarado(doc?.documento ?? null, doc?.tipo ?? null) ?? { removido: true },
    });
  }));
  return pedidoSerializado(pedidoId);
}

/** Pré-conta: a conta como está, com a divisão igual por pessoa do que falta pagar. Cada impressão fica na trilha. */
export async function preConta(pedidoId: string, dados: { clientId: string; pessoas?: number }, autor: Autor) {
  const pedido = await buscarPedido(prisma, pedidoId);
  if (!pedido) throw invalido("Pedido inexistente.");
  const visao = serializarPedido(pedido);
  const n = dados.pessoas ?? pedido.comanda.pessoas;
  if (!(await eventoJaRegistrado(dados.clientId))) {
    await gravarUmaVez(chaveDoEvento(dados.clientId), () => prisma.$transaction((tx) => registrarEvento(tx, autor, {
      chave: chaveDoEvento(dados.clientId), tipo: "PRE_CONTA", turnoId: pedido.turnoId, pedidoId, comandaId: pedido.comandaId,
      depois: { total: visao.totais.total, pessoas: n },
    })));
  }
  return { ...visao, divisao: { pessoas: n, porPessoa: dividirIgual(visao.situacao.restante, n).map(comoTexto) }, emitidaEm: new Date() };
}

/**
 * Fecha a conta paga. Com a NFC-e ligada, a conta vai para AGUARDANDO_NOTA com a nota já montada na mesma
 * transação, e só fecha quando a SEFAZ autoriza (envio fora da transação). Nota que não pode ser montada
 * (cadastro fiscal incompleto, certificado) desfaz tudo: a conta continua aberta, com a mensagem do que falta.
 */
export async function fecharPedido(pedidoId: string, clientId: string, autor: Autor) {
  const comNota = await emissaoLigada();
  const preparada = await prisma.$transaction(async (tx) => {
    const pedido = await travarPedido(tx, pedidoId);
    if (pedido.status === "FECHADO") return false; // reenvio
    if (pedido.status === "AGUARDANDO_NOTA") return true; // reenvio: a nota já existe
    if (pedido.status === "CANCELADO") throw conflito("Esta conta foi cancelada.");
    if (pedido.status === "DIVIDIDA") throw conflito("Esta conta está dividida: feche cada parte, ou desfaça a divisão.");
    if (pedido.turno.status !== "ABERTO") throw conflito("O turno desta conta já foi fechado.");
    const ativos = itensAtivos(pedido.itens);
    if (ativos.length === 0) throw conflito("Conta sem itens: cancele em vez de fechar.");
    const totais = totaisDoPedido(pedido);
    let situacao;
    try {
      situacao = situacaoDoPagamento(totais.total, pagamentosAprovados(pedido.pagamentos));
    } catch (erro) {
      if (erro instanceof PagamentoInvalido) throw conflito(`${erro.message} Estorne o pagamento a mais antes de fechar.`);
      throw erro;
    }
    if (situacao.restante.gt(0)) throw conflito(`Ainda faltam R$ ${comoTexto(situacao.restante)} para fechar a conta.`);

    // Rateio: desconto, acréscimo e taxa distribuídos pelos itens; a soma de cada um bate com o total da conta.
    const rateio = ratearPorItens(ativos.map((i) => i.valorBruto), totais, ativos.map((i) => i.cortesia));
    for (const [indice, item] of ativos.entries()) {
      await tx.pdvItemPedido.update({
        where: { id: item.id },
        data: { descontoRateado: rateio[indice].desconto, acrescimoRateado: rateio[indice].acrescimo, taxaServicoRateada: rateio[indice].taxaServico },
      });
    }
    // O troco fica gravado no último pagamento em dinheiro (é ele que entra no esperado do caixa).
    await redistribuirTroco(tx, { id: pedidoId, total: totais.total });
    if (comNota) {
      await tx.pdvPedido.update({
        where: { id: pedidoId },
        data: {
          status: "AGUARDANDO_NOTA", documentoTipo: "NFCE", subtotal: totais.subtotal, taxaServicoValor: totais.taxaServico,
          descontoValor: totais.desconto, total: totais.total, trocoValor: situacao.troco,
        },
      });
      await prepararNota(tx, pedidoId, autor);
      await registrarEvento(tx, autor, {
        chave: chaveDoEvento(clientId), tipo: "CONTA_AGUARDANDO_NOTA", turnoId: pedido.turnoId, pedidoId, comandaId: pedido.comandaId,
        depois: { total: comoTexto(totais.total), troco: comoTexto(situacao.troco), pagamentos: pagamentosAprovados(pedido.pagamentos).map((p) => ({ forma: p.forma, valor: comoTexto(p.valor) })) },
      });
      return true;
    }
    const agora = new Date();
    await tx.pdvPedido.update({
      where: { id: pedidoId },
      data: {
        status: "FECHADO", subtotal: totais.subtotal, taxaServicoValor: totais.taxaServico, descontoValor: totais.desconto,
        total: totais.total, trocoValor: situacao.troco, fechadoEm: agora, fechadoPorId: autor.userId,
      },
    });
    await tx.pdvComanda.update({ where: { id: pedido.comandaId }, data: { status: "FECHADA" } });
    await registrarEvento(tx, autor, {
      chave: chaveDoEvento(clientId), tipo: "CONTA_FECHADA", turnoId: pedido.turnoId, pedidoId, comandaId: pedido.comandaId,
      depois: { total: comoTexto(totais.total), troco: comoTexto(situacao.troco), pagamentos: pagamentosAprovados(pedido.pagamentos).map((p) => ({ forma: p.forma, valor: comoTexto(p.valor) })) },
    });
    await registrarNaTrilha(tx, autor, {
      acao: "PDV_CONTA_FECHADA", entidade: "PdvPedido", entidadeId: pedidoId,
      depois: { total: comoTexto(totais.total), troco: comoTexto(situacao.troco), pagamentos: pagamentosAprovados(pedido.pagamentos).map((p) => ({ forma: p.forma, valor: comoTexto(p.valor) })) }
    });
    return false;
  }, { timeout: 20_000 });
  if (preparada) await enviarNotaDaConta(pedidoId, autor);
  return pedidoSerializado(pedidoId);
}

export async function cancelarPedido(pedidoId: string, dados: { clientId: string; motivo?: string; motivoId?: string; autorizacao: Autorizacao }, autor: Autor) {
  const repetido = await jaAplicado(dados.clientId);
  if (repetido) return repetido;
  const supervisorId = await validarSupervisor(dados.autorizacao, autor);
  const { motivo, motivoId } = await resolverMotivo("CANCELAMENTO", dados);
  const aImprimir = await prisma.$transaction(async (tx) => {
    const pedido = await travarPedidoAberto(tx, pedidoId);
    if (pagamentosAprovados(pedido.pagamentos).length > 0) throw conflito("A conta tem pagamento. Estorne os pagamentos antes de cancelar.");
    // O que já foi para a produção: cada ambiente recebe a comanda de cancelamento.
    // Comanda que ainda não saiu perde os itens (não são perda); o que já saiu recebe a de cancelamento.
    const marcados = itensAtivos(pedido.itens).filter((i) => i.enviadoProducaoEm);
    const retirados = await retirarDaComandaQueNaoSaiu(tx, marcados.map((i) => i.id));
    const enviados = marcados.filter((i) => !retirados.has(i.id));
    const ambientePorItem = await ambientesDaProducao(tx, enviados.map((i) => i.id));
    const fila = await enfileirar(tx, { tipo: "CANCELAMENTO", chave: dados.clientId, pedido, itens: enviados, autor, motivo, ambientePorItem });
    const antes = totaisDoPedido(pedido).total;
    const perdidos = new Set(enviados.map((i) => i.id));
    for (const item of itensAtivos(pedido.itens)) {
      await tx.pdvItemPedido.update({ where: { id: item.id }, data: { status: perdidos.has(item.id) ? "PERDA" : "CANCELADO" } });
    }
    await recalcular(tx, pedidoId);
    await tx.pdvPedido.update({ where: { id: pedidoId }, data: { status: "CANCELADO", fechadoEm: new Date(), fechadoPorId: autor.userId } });
    await tx.pdvComanda.update({ where: { id: pedido.comandaId }, data: { status: "FECHADA" } });
    await registrarAjuste(tx, {
      clientId: dados.clientId, tipo: "CANCELAMENTO_PEDIDO", pedidoId, turnoId: pedido.turnoId, motivo, motivoId, supervisorId,
      valorAntes: antes, valorDepois: 0, detalhe: { itens: itensAtivos(pedido.itens).length },
    }, autor);
    return fila.aImprimir;
  });
  imprimirEmSegundoPlano(aImprimir);
  return pedidoSerializado(pedidoId);
}
