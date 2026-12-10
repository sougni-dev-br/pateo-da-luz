// Conta dividida (docs/PDV_CONTA_DIVIDIDA_PLANO.md): divide em N partes iguais com itens proporcionais; cada parte
// recebe, fecha e tem a sua NFC-e (com o CPF dela, se quiser). A conta fecha quando a última parte conclui.
import { prisma } from "../../config/database.js";
import { comoTexto } from "../../shared/dinheiro.js";
import { emissaoLigada, enviarNotaDaConta, prepararNota } from "../fiscal/emissao/emissao.service.js";
import { redistribuirTroco } from "./caixa.service.js";
import { PagamentoInvalido, ratearPorItens, situacaoDoPagamento } from "./calculo.js";
import { concluirDivisaoSeCompleta } from "./divisao.base.js";
import { DivisaoInvalida, dividirConta, restanteDosItens, type ItemParaDividir, type ParteCalculada } from "./divisao.calculo.js";
import { documentoDoConsumidor } from "./documento.js";
import { chaveDoEvento, documentoMascarado, eventoJaRegistrado, gravarUmaVez, registrarEvento } from "./evento.service.js";
import { conflito, invalido, naoEncontrado, type Autor } from "./pdv.erros.js";
import {
  itensAtivos, pagamentosAprovados, pedidoSerializado, totaisDoPedido, travarPedido, travarPedidoAberto, type PedidoCompleto, type Tx,
} from "./pedido.base.js";
import { validarSupervisor, type Autorizacao } from "./supervisao.service.js";

const erroDaDivisao = (erro: unknown): never => {
  if (erro instanceof DivisaoInvalida) throw invalido(erro.message);
  throw erro;
};

/** Grava as partes calculadas (com a fração de cada item), numeradas a partir de `primeiraOrdem`. */
async function gravarPartes(tx: Tx, pedidoId: string, divisaoId: string, partes: ParteCalculada[], primeiraOrdem: number) {
  for (const [k, parte] of partes.entries()) {
    await tx.pdvParte.create({
      data: {
        divisaoId, pedidoId, ordem: primeiraOrdem + k, taxaServico: parte.taxaServico, total: parte.total,
        itens: {
          create: parte.itens.map((f) => ({
            itemId: f.itemId, valorBruto: f.valorBruto, desconto: f.desconto, acrescimo: f.acrescimo, taxaServico: f.taxaServico,
            quantidadeFiscal: f.quantidadeFiscal, valorUnitarioFiscal: f.valorUnitarioFiscal,
          })),
        },
      },
    });
  }
}

/** Itens ativos com o rateio da conta (o mesmo do fechamento), prontos para dividir. */
function itensComRateio(pedido: PedidoCompleto) {
  const ativos = itensAtivos(pedido.itens);
  if (ativos.length === 0) throw conflito("Conta sem itens: não há o que dividir.");
  const totais = totaisDoPedido(pedido);
  const rateio = ratearPorItens(ativos.map((i) => i.valorBruto), totais, ativos.map((i) => i.cortesia));
  const itens: ItemParaDividir[] = ativos.map((i, k) => ({
    itemId: i.id, descricao: i.descricaoVendida, quantidade: i.quantidade, valorBruto: i.valorBruto,
    desconto: rateio[k].desconto, acrescimo: rateio[k].acrescimo, taxaServico: rateio[k].taxaServico,
  }));
  return { ativos, totais, rateio, itens };
}

/**
 * Divide a conta aberta em `pessoas` partes iguais. Só sem pagamento: quem já pagou parte da conta sem divisão
 * estorna antes, ou recebe o restante sem dividir. Os totais da conta ficam congelados (não aceita mais item nem
 * desconto); para mudar, desfaz a divisão. Reenvio com o mesmo clientId devolve a conta como está.
 */
export async function dividirPedido(pedidoId: string, dados: { clientId: string; pessoas: number }, autor: Autor) {
  if (await prisma.pdvDivisao.findUnique({ where: { clientId: dados.clientId }, select: { id: true } })) return pedidoSerializado(pedidoId);
  await gravarUmaVez(chaveDoEvento(dados.clientId), () => prisma.$transaction(async (tx) => {
    const pedido = await travarPedidoAberto(tx, pedidoId);
    if (pagamentosAprovados(pedido.pagamentos).length > 0) {
      throw conflito("A conta já tem pagamento. Estorne antes de dividir, ou receba o restante sem dividir.");
    }
    const { ativos, totais, rateio, itens } = itensComRateio(pedido);
    let partes: ParteCalculada[] = [];
    try {
      partes = dividirConta(itens, dados.pessoas);
    } catch (erro) {
      erroDaDivisao(erro);
    }
    // O rateio por item fica gravado como no fechamento: é ele que a nota de cada parte reparte.
    for (const [k, item] of ativos.entries()) {
      await tx.pdvItemPedido.update({
        where: { id: item.id },
        data: { descontoRateado: rateio[k].desconto, acrescimoRateado: rateio[k].acrescimo, taxaServicoRateada: rateio[k].taxaServico },
      });
    }
    const divisao = await tx.pdvDivisao.create({ data: { clientId: dados.clientId, pedidoId, pessoas: dados.pessoas, criadaPorId: autor.userId } });
    await gravarPartes(tx, pedidoId, divisao.id, partes, 1);
    await tx.pdvPedido.update({
      where: { id: pedidoId },
      data: { status: "DIVIDIDA", subtotal: totais.subtotal, taxaServicoValor: totais.taxaServico, descontoValor: totais.desconto, total: totais.total },
    });
    // Partes não são clientes: três que racham em duas continuam três.
    if (!pedido.comanda.pessoasInformadas) await tx.pdvComanda.update({ where: { id: pedido.comandaId }, data: { pessoas: dados.pessoas } });
    await registrarEvento(tx, autor, {
      chave: chaveDoEvento(dados.clientId), tipo: "CONTA_DIVIDIDA", turnoId: pedido.turnoId, pedidoId, comandaId: pedido.comandaId,
      depois: { pessoas: dados.pessoas, total: comoTexto(totais.total), partes: partes.map((p) => comoTexto(p.total)) },
    });
  }));
  return pedidoSerializado(pedidoId);
}

/** Nota de parte que ainda vale ou espera a SEFAZ. A cancelada, a recusada e a descartada não seguram a divisão. */
const temNota = (tx: Tx, pedidoId: string) => tx.notaFiscal.count({
  where: { pedidoId, parteId: { not: null }, estado: { in: ["ENVIADA", "AUTORIZADA", "CONTINGENCIA_PENDENTE", "SUBSTITUIDA"] } },
});

/** Desfaz a divisão enquanto nenhuma parte tem pagamento nem nota válida: a conta volta a aberta, inteira. */
export async function desfazerDivisao(pedidoId: string, dados: { clientId: string }, autor: Autor) {
  if (await eventoJaRegistrado(dados.clientId)) return pedidoSerializado(pedidoId);
  await gravarUmaVez(chaveDoEvento(dados.clientId), () => prisma.$transaction(async (tx) => {
    const pedido = await travarPedidoAberto(tx, pedidoId, "DIVIDIDA");
    if (pagamentosAprovados(pedido.pagamentos).length > 0) throw conflito("Alguma parte já tem pagamento: estorne antes de desfazer a divisão.");
    if (pedido.partes.some((p) => p.status !== "ABERTA") || (await temNota(tx, pedidoId)) > 0) {
      throw conflito("Alguma parte já foi fechada: a divisão não pode mais ser desfeita.");
    }
    await tx.pdvParte.updateMany({ where: { pedidoId, status: "ABERTA" }, data: { status: "SUBSTITUIDA" } });
    await tx.pdvDivisao.updateMany({ where: { pedidoId, estado: "ATIVA" }, data: { estado: "DESFEITA", desfeitaEm: new Date() } });
    await tx.pdvPedido.update({ where: { id: pedidoId }, data: { status: "ABERTO" } });
    await registrarEvento(tx, autor, {
      chave: chaveDoEvento(dados.clientId), tipo: "DIVISAO_DESFEITA", turnoId: pedido.turnoId, pedidoId, comandaId: pedido.comandaId,
      antes: { pessoas: pedido.partes.length },
    });
  }));
  return pedidoSerializado(pedidoId);
}

/**
 * Refaz a divisão do que falta (alguém foi embora, chegou mais um): as partes ainda abertas e sem pagamento são
 * substituídas por `pessoas` partes novas sobre o restante dos itens. Partes fechadas ficam como estão. Pede supervisor.
 */
export async function redividir(
  pedidoId: string, dados: { clientId: string; pessoas: number; motivo: string; autorizacao: Autorizacao }, autor: Autor,
) {
  if (await prisma.pdvDivisao.findUnique({ where: { clientId: dados.clientId }, select: { id: true } })) return pedidoSerializado(pedidoId);
  const supervisorId = await validarSupervisor(dados.autorizacao, autor);
  await gravarUmaVez(chaveDoEvento(dados.clientId), () => prisma.$transaction(async (tx) => {
    const pedido = await travarPedidoAberto(tx, pedidoId, "DIVIDIDA");
    const abertas = pedido.partes.filter((p) => p.status === "ABERTA");
    if (abertas.length === 0) throw conflito("Não há parte aberta para dividir de novo.");
    if (pagamentosAprovados(pedido.pagamentos.filter((p) => p.parteId && abertas.some((a) => a.id === p.parteId))).length > 0) {
      throw conflito("Uma parte aberta já tem pagamento: estorne ou feche essa parte antes de dividir de novo.");
    }
    const fechadas = pedido.partes.filter((p) => p.status !== "ABERTA").map((p) => p.id);
    const jaConcluidas = await tx.pdvParteItem.findMany({ where: { parteId: { in: fechadas } } });
    const { itens } = itensComRateio(pedido);
    let partes: ParteCalculada[] = [];
    try {
      partes = dividirConta(restanteDosItens(itens, jaConcluidas), dados.pessoas);
    } catch (erro) {
      erroDaDivisao(erro);
    }
    const anterior = await tx.pdvDivisao.findFirstOrThrow({ where: { pedidoId, estado: "ATIVA" } });
    await tx.pdvParte.updateMany({ where: { id: { in: abertas.map((p) => p.id) } }, data: { status: "SUBSTITUIDA" } });
    await tx.pdvDivisao.update({ where: { id: anterior.id }, data: { estado: "DESFEITA", desfeitaEm: new Date() } });
    const nova = await tx.pdvDivisao.create({
      data: { clientId: dados.clientId, pedidoId, pessoas: dados.pessoas, versao: anterior.versao + 1, criadaPorId: autor.userId },
    });
    // As partes novas seguem a numeração das que ficaram (as substituídas liberam a ordem: índice parcial).
    const ultimaOrdem = await tx.pdvParte.aggregate({ where: { pedidoId, status: { not: "SUBSTITUIDA" } }, _max: { ordem: true } });
    await gravarPartes(tx, pedidoId, nova.id, partes, (ultimaOrdem._max.ordem ?? 0) + 1);
    if (!pedido.comanda.pessoasInformadas) {
      await tx.pdvComanda.update({ where: { id: pedido.comandaId }, data: { pessoas: fechadas.length + dados.pessoas } });
    }
    await registrarEvento(tx, autor, {
      chave: chaveDoEvento(dados.clientId), tipo: "DIVISAO_REFEITA", turnoId: pedido.turnoId, pedidoId, comandaId: pedido.comandaId,
      supervisorId, motivo: dados.motivo,
      antes: { abertas: abertas.map((p) => ({ parte: p.ordem, total: comoTexto(p.total) })) },
      depois: { pessoas: dados.pessoas, partes: partes.map((p) => comoTexto(p.total)), versao: nova.versao },
    });
  }));
  return pedidoSerializado(pedidoId);
}

/** CPF/CNPJ na nota da parte: cada pessoa informa (ou tira) o seu antes de fechar a parte. */
export async function informarConsumidorDaParte(pedidoId: string, parteId: string, dados: { clientId: string; documento: string | null }, autor: Autor) {
  const { documento } = dados;
  const informado = Boolean(documento && documento.replace(/\D/g, "") !== "");
  const doc = informado ? documentoDoConsumidor(documento!) : null;
  if (informado && !doc) throw invalido("CPF ou CNPJ inválido.");
  if (await eventoJaRegistrado(dados.clientId)) return pedidoSerializado(pedidoId);
  await gravarUmaVez(chaveDoEvento(dados.clientId), () => prisma.$transaction(async (tx) => {
    const pedido = await travarPedidoAberto(tx, pedidoId, "DIVIDIDA");
    const parte = pedido.partes.find((p) => p.id === parteId);
    if (!parte) throw naoEncontrado("Parte da conta");
    if (parte.status !== "ABERTA") throw conflito(`A parte ${parte.ordem} já foi fechada: o CPF não muda mais.`);
    await tx.pdvParte.update({ where: { id: parteId }, data: { consumidorDocumento: doc?.documento ?? null, consumidorTipo: doc?.tipo ?? null } });
    // A trilha guarda só o tipo e os dois últimos dígitos, nunca o documento inteiro.
    await registrarEvento(tx, autor, {
      chave: chaveDoEvento(dados.clientId), tipo: "CONSUMIDOR", turnoId: pedido.turnoId, pedidoId,
      antes: { parte: parte.ordem, ...(documentoMascarado(parte.consumidorDocumento, parte.consumidorTipo) ?? {}) },
      depois: { parte: parte.ordem, ...(documentoMascarado(doc?.documento ?? null, doc?.tipo ?? null) ?? { removido: true }) },
    });
  }));
  return pedidoSerializado(pedidoId);
}

/**
 * Fecha a parte paga. Com a NFC-e ligada, a parte espera a nota (montada na mesma transação, enviada depois);
 * sem NFC-e, conclui na hora. A última parte concluída fecha a conta. Reenvio devolve a conta como está.
 */
export async function fecharParte(pedidoId: string, parteId: string, clientId: string, autor: Autor) {
  const comNota = await emissaoLigada();
  const preparada = await prisma.$transaction(async (tx) => {
    const pedido = await travarPedido(tx, pedidoId);
    const parte = pedido.partes.find((p) => p.id === parteId);
    if (!parte) throw naoEncontrado("Parte da conta");
    if (parte.status === "CONCLUIDA") return false; // reenvio
    if (parte.status === "AGUARDANDO_NOTA") return true; // reenvio: a nota já existe
    if (pedido.status !== "DIVIDIDA") throw conflito("Esta conta não está dividida.");
    if (pedido.turno.status !== "ABERTO") throw conflito("O turno desta conta já foi fechado.");
    const aprovados = pagamentosAprovados(pedido.pagamentos.filter((p) => p.parteId === parteId));
    let situacao;
    try {
      situacao = situacaoDoPagamento(parte.total, aprovados);
    } catch (erro) {
      if (erro instanceof PagamentoInvalido) throw conflito(`${erro.message} Estorne o pagamento a mais antes de fechar a parte.`);
      throw erro;
    }
    if (situacao.restante.gt(0)) throw conflito(`Ainda faltam R$ ${comoTexto(situacao.restante)} para fechar a parte ${parte.ordem}.`);
    await redistribuirTroco(tx, { id: pedidoId, total: parte.total, parteId });
    await tx.pdvParte.update({
      where: { id: parteId },
      data: comNota ? { status: "AGUARDANDO_NOTA", trocoValor: situacao.troco } : { status: "CONCLUIDA", trocoValor: situacao.troco, concluidaEm: new Date() },
    });
    if (comNota) await prepararNota(tx, pedidoId, autor, undefined, parteId);
    await registrarEvento(tx, autor, {
      chave: chaveDoEvento(clientId), tipo: "PARTE_FECHADA", turnoId: pedido.turnoId, pedidoId, comandaId: pedido.comandaId,
      depois: {
        parte: parte.ordem, de: pedido.partes.length, total: comoTexto(parte.total), troco: comoTexto(situacao.troco), aguardandoNota: comNota,
        pagamentos: aprovados.map((p) => ({ forma: p.forma, valor: comoTexto(p.valor) })),
      },
    });
    if (!comNota) await concluirDivisaoSeCompleta(tx, pedidoId, autor);
    return comNota;
  }, { timeout: 20_000 });
  if (preparada) await enviarNotaDaConta(pedidoId, autor, parteId);
  return pedidoSerializado(pedidoId);
}
