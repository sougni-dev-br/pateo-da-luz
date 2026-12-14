// Mesas e comandas: mapa, abrir, pedir conta, transferir de mesa e juntar.
import { prisma } from "../../config/database.js";
import { comoTexto } from "../../shared/dinheiro.js";
import { ajusteJaFeito, registrarAjuste } from "./auditoria.service.js";
import { chaveDoEvento, eventoJaRegistrado, gravarUmaVez, registrarEvento } from "./evento.service.js";
import { conflito, idempotente, invalido, naoEncontrado, sessaoEhDoAutor, type Autor } from "./pdv.erros.js";
import { pagamentosAprovados, pedidoSerializado, recalcular, travarPedidoAberto, travarTurnoAberto, type Tx } from "./pedido.base.js";
import { avisarMudancaDeMesa, imprimirEmSegundoPlano } from "./producao/producao.service.js";
import { configuracao, modosDeVenda, turnoAberto } from "./turno.service.js";

const ABERTAS = ["ABERTA", "CONTA_PEDIDA"] as const;

/** Status de cada mesa vem das comandas abertas: livre, ocupada ou conta pedida. */
export async function mapa() {
  const [config, mesas, comandas] = await Promise.all([
    configuracao(),
    prisma.pdvMesa.findMany({ where: { ativa: true }, orderBy: { numero: "asc" } }),
    prisma.pdvComanda.findMany({
      where: { status: { in: [...ABERTAS] } },
      orderBy: { abertaEm: "asc" },
      include: {
        pedidos: {
          where: { status: { in: ["ABERTO", "AGUARDANDO_NOTA", "DIVIDIDA"] } },
          select: { id: true, status: true, total: true, impressoes: { where: { status: { in: ["FALHOU", "SEM_IMPRESSORA"] } }, select: { id: true }, take: 1 }, partes: { where: { status: { not: "SUBSTITUIDA" } }, select: { status: true } }, _count: { select: { itens: { where: { status: "ATIVO" } } } } },
        },
      },
    }),
  ]);
  const visao = (c: (typeof comandas)[number]) => ({
    id: c.id, numero: c.numero, cartao: c.cartao, status: c.status, pessoas: c.pessoas, abertaEm: c.abertaEm,
    pedidoId: c.pedidos[0]?.id ?? null, aguardandoNota: c.pedidos[0]?.status === "AGUARDANDO_NOTA", total: comoTexto(c.pedidos[0]?.total ?? 0), itens: c.pedidos[0]?._count.itens ?? 0,
    producaoParada: (c.pedidos[0]?.impressoes.length ?? 0) > 0,
    // Conta dividida: quantas partes já fecharam ("Dividida · 1 de 3").
    divisao: c.pedidos[0]?.status === "DIVIDIDA"
      ? { partes: c.pedidos[0].partes.length, concluidas: c.pedidos[0].partes.filter((p) => p.status === "CONCLUIDA").length }
      : null,
  });
  return {
    mesas: mesas.map((m) => {
      const daMesa = comandas.filter((c) => c.mesaId === m.id).map(visao);
      const status = daMesa.length === 0 ? "LIVRE" : daMesa.some((c) => c.status === "CONTA_PEDIDA") ? "CONTA_PEDIDA" : "OCUPADA";
      return { id: m.id, numero: m.numero, nome: m.nome, capacidade: m.capacidade, status, comandas: daMesa };
    }),
    avulsas: comandas.filter((c) => !c.mesaId && c.cartao === null).map(visao),
    cartoes: comandas.filter((c) => c.cartao !== null).sort((a, b) => a.numero - b.numero).map(visao),
    modos: modosDeVenda(config),
  };
}

/** Reabrindo uma conta de balcão: o número dela, ou o próximo livre se outra comanda aberta já o usa. */
async function numeroLivreNoBalcao(tx: Tx, numero: number) {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('pdv-comanda-balcao'))`;
  const emUso = await tx.pdvComanda.count({ where: { mesaId: null, cartao: null, numero, status: { in: [...ABERTAS] } } });
  return emUso > 0 ? proximoNumeroAvulso(tx) : numero;
}

async function proximoNumeroAvulso(tx: Tx) {
  const ultima = await tx.pdvComanda.aggregate({ where: { mesaId: null, cartao: null, status: { in: [...ABERTAS] } }, _max: { numero: true } });
  return (ultima._max.numero ?? 0) + 1;
}

/**
 * O que muda ao reabrir uma conta fechada (cupom cancelado). Balcão e cartão podem ter sido reusados nesse meio tempo:
 * a conta de um cartão que já está com outro cliente volta sem ele, como conta da mesa em que estava ou como balcão
 * (o número do cartão fica na trilha da abertura).
 */
export async function dadosParaReabrir(tx: Tx, comanda: { mesaId: string | null; numero: number; cartao: number | null }) {
  if (comanda.cartao === null) return comanda.mesaId ? {} : { numero: await numeroLivreNoBalcao(tx, comanda.numero) };
  if ((await comandasAbertasDoCartao(tx, comanda.cartao)) === 0) return {};
  if (comanda.mesaId) return { cartao: null, numero: (await tx.pdvMesa.findUniqueOrThrow({ where: { id: comanda.mesaId } })).numero };
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('pdv-comanda-balcao'))`;
  return { cartao: null, numero: await proximoNumeroAvulso(tx) };
}

/** Com a trava do cartão: dois aparelhos no mesmo cartão ao mesmo tempo, o segundo espera e vê o primeiro. */
async function comandasAbertasDoCartao(tx: Tx, cartao: number) {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('pdv-comanda-cartao'), ${cartao}::int)`;
  return tx.pdvComanda.count({ where: { cartao, status: { in: [...ABERTAS] } } });
}

/** Cada forma de abrir conta só vale com o modo ligado; o que já está aberto continua sendo atendido. */
/** Devolve a comanda do próprio pedido quando o reenvio chegou antes de o primeiro terminar. */
async function conferirCartao(tx: Tx, clientId: string, cartao: number, config: { comandaDe: number; comandaAte: number }) {
  if (cartao < config.comandaDe || cartao > config.comandaAte) throw invalido(`As comandas vão de ${config.comandaDe} a ${config.comandaAte}.`);
  if ((await comandasAbertasDoCartao(tx, cartao)) === 0) return null;
  const mesmoPedido = await tx.pdvComanda.findUnique({ where: { clientId } });
  if (!mesmoPedido) throw conflito(`A comanda ${cartao} já está aberta.`);
  return mesmoPedido;
}

export async function abrirComanda(dados: { clientId: string; mesaId?: string; cartao?: number; pessoas?: number; sessaoId?: string }, autor: Autor) {
  const sessaoDoAutor = autor.sessao;
  if (!sessaoDoAutor) throw conflito("Entre num terminal antes de atender.");
  if (dados.sessaoId && dados.sessaoId !== sessaoDoAutor.id) throw conflito("A sessão informada não é a deste terminal. Recarregue o PDV.");
  const comanda = await idempotente(
    () => prisma.pdvComanda.findUnique({ where: { clientId: dados.clientId } }),
    () => prisma.$transaction(async (tx) => {
      const turno = await turnoAberto(tx);
      if (!turno) throw conflito("Abra o turno do caixa antes de começar a vender.");
      await travarTurnoAberto(tx, turno.id);
      const sessao = await tx.pdvSessao.findUnique({ where: { id: sessaoDoAutor.id } });
      if (!sessao || sessao.fechadaEm || sessao.turnoId !== turno.id) throw conflito("Sua sessão no terminal não está aberta. Entre no terminal de novo.");
      if (!sessaoEhDoAutor(sessao, autor)) throw conflito("Esta sessão é de outro operador.");
      const config = await configuracao(tx);
      let numero: number;
      let numeroDaMesa: number | null = null;
      if (dados.mesaId) {
        if (!config.usaMesas) throw conflito("O restaurante não usa mesas.");
        const mesa = await tx.pdvMesa.findUnique({ where: { id: dados.mesaId } });
        if (!mesa?.ativa) throw naoEncontrado("Mesa");
        numero = numeroDaMesa = mesa.numero;
        if (dados.cartao) {
          if (config.fichaNaMesa !== "CONTA_PROPRIA" || !config.usaComandas) throw conflito("Aqui a comanda não fica na mesa: abra uma das duas.");
          const jaAberta = await conferirCartao(tx, dados.clientId, dados.cartao, config);
          if (jaAberta) return jaAberta;
          numero = dados.cartao;
        }
      } else if (dados.cartao) {
        if (!config.usaComandas) throw conflito("O restaurante não usa comanda numerada.");
        const jaAberta = await conferirCartao(tx, dados.clientId, dados.cartao, config);
        if (jaAberta) return jaAberta;
        numero = dados.cartao;
      } else {
        if (!config.usaBalcao) throw conflito("O restaurante não usa venda de balcão.");
        // Dois caixas abrindo balcão ao mesmo tempo não pegam o mesmo número.
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('pdv-comanda-balcao'))`;
        numero = await proximoNumeroAvulso(tx);
      }
      const pessoas = dados.pessoas ?? 1;
      const pessoasInformadas = dados.pessoas !== undefined || (!dados.mesaId && !dados.cartao);
      const criada = await tx.pdvComanda.create({
        data: {
          clientId: dados.clientId, mesaId: dados.mesaId ?? null, cartao: dados.cartao ?? null, numero, pessoas, pessoasInformadas, abertaPorId: autor.userId,
          pedidos: {
            create: {
              // O pedido herda o clientId da comanda: o reenvio da abertura nunca cria um segundo pedido.
              clientId: `${dados.clientId}:p`, sessaoId: sessao.id, turnoId: turno.id, dataOperacional: turno.dataOperacional,
              taxaServicoPercentual: config.taxaServicoPercentual,
            },
          },
        },
        include: { pedidos: { select: { id: true } } },
      });
      await registrarEvento(tx, autor, {
        chave: chaveDoEvento(dados.clientId), tipo: "CONTA_ABERTA", turnoId: turno.id, comandaId: criada.id, pedidoId: criada.pedidos[0]?.id,
        depois: { mesa: numeroDaMesa, comanda: numero, pessoas, ...(dados.cartao ? { cartao: dados.cartao } : {}) },
      });
      return criada;
    }),
  );
  const pedido = await prisma.pdvPedido.findUnique({ where: { clientId: `${comanda.clientId}:p` }, select: { id: true } });
  if (!pedido) throw naoEncontrado("Pedido da comanda");
  return pedidoSerializado(pedido.id);
}

async function pedidoAbertoDaComanda(tx: Tx, comandaId: string) {
  const pedido = await tx.pdvPedido.findFirst({ where: { comandaId, status: "ABERTO" }, select: { id: true } });
  if (!pedido) throw conflito("Esta comanda não tem conta aberta.");
  return travarPedidoAberto(tx, pedido.id);
}

/** Reenvio de uma ação já registrada na trilha: devolve a conta como está. */
async function repetida(clientId: string) {
  const feito = await eventoJaRegistrado(clientId);
  return feito?.pedidoId ? pedidoSerializado(feito.pedidoId) : null;
}

async function repetidaOuErro(clientId: string) {
  const conta = await repetida(clientId);
  if (!conta) throw conflito("Esta ação já foi registrada. Atualize a conta.");
  return conta;
}

export async function pedirConta(comandaId: string, clientId: string, autor: Autor) {
  const ja = await repetida(clientId);
  if (ja) return ja;
  const pedidoId = await gravarUmaVez(chaveDoEvento(clientId), () => prisma.$transaction(async (tx) => {
    const pedido = await pedidoAbertoDaComanda(tx, comandaId);
    await tx.pdvComanda.update({ where: { id: comandaId }, data: { status: "CONTA_PEDIDA" } });
    await registrarEvento(tx, autor, { chave: chaveDoEvento(clientId), tipo: "CONTA_PEDIDA", turnoId: pedido.turnoId, pedidoId: pedido.id, comandaId, antes: { status: pedido.comanda.status } });
    return pedido.id;
  }));
  return pedidoId ? pedidoSerializado(pedidoId) : repetidaOuErro(clientId);
}

export async function alterarPessoas(comandaId: string, dados: { clientId: string; pessoas: number }, autor: Autor) {
  const ja = await repetida(dados.clientId);
  if (ja) return ja;
  const pedidoId = await gravarUmaVez(chaveDoEvento(dados.clientId), () => prisma.$transaction(async (tx) => {
    const pedido = await pedidoAbertoDaComanda(tx, comandaId);
    await tx.pdvComanda.update({ where: { id: comandaId }, data: { pessoas: dados.pessoas, pessoasInformadas: true } });
    await registrarEvento(tx, autor, {
      chave: chaveDoEvento(dados.clientId), tipo: "PESSOAS", turnoId: pedido.turnoId, pedidoId: pedido.id, comandaId,
      antes: { pessoas: pedido.comanda.pessoas }, depois: { pessoas: dados.pessoas },
    });
    return pedido.id;
  }));
  return pedidoId ? pedidoSerializado(pedidoId) : repetidaOuErro(dados.clientId);
}

export async function transferirMesa(comandaId: string, dados: { clientId: string; mesaId: string; motivo: string }, autor: Autor) {
  const feito = await ajusteJaFeito(prisma, dados.clientId);
  if (feito?.pedidoId) return pedidoSerializado(feito.pedidoId);
  let aImprimir: string[] = [];
  const pedidoId = await prisma.$transaction(async (tx) => {
    const pedido = await pedidoAbertoDaComanda(tx, comandaId);
    const mesa = await tx.pdvMesa.findUnique({ where: { id: dados.mesaId } });
    if (!mesa?.ativa) throw naoEncontrado("Mesa");
    const config = await configuracao(tx);
    // Fora do "cada ficha paga a sua", a comanda que o cliente carrega não se senta numa mesa; a que já está, pode mudar.
    if (pedido.comanda.cartao !== null && pedido.comanda.mesaId === null && config.fichaNaMesa !== "CONTA_PROPRIA") {
      throw invalido("Comanda numerada não muda de mesa: o cliente segue com o número dele.");
    }
    if (!config.usaMesas) throw conflito("O restaurante não usa mesas.");
    if (pedido.comanda.mesaId === mesa.id) throw invalido("A comanda já está nesta mesa.");
    await tx.pdvComanda.update({ where: { id: comandaId }, data: { mesaId: mesa.id, numero: pedido.comanda.cartao ?? mesa.numero } });
    const naNovaMesa = { ...pedido, comanda: { ...pedido.comanda, numero: pedido.comanda.cartao ?? mesa.numero, mesa } };
    aImprimir = await avisarMudancaDeMesa(tx, {
      chave: dados.clientId, de: pedido, para: naNovaMesa, itens: pedido.itens.filter((i) => i.status === "ATIVO"), autor, motivo: dados.motivo,
    });
    await registrarAjuste(tx, {
      clientId: dados.clientId, tipo: "TRANSFERENCIA_MESA", pedidoId: pedido.id, turnoId: pedido.turnoId, motivo: dados.motivo,
      detalhe: { deMesa: pedido.comanda.mesa?.numero ?? null, paraMesa: mesa.numero },
    }, autor);
    return pedido.id;
  });
  imprimirEmSegundoPlano(aImprimir);
  return pedidoSerializado(pedidoId);
}

/** Junta a comanda de origem na de destino: os itens mudam de conta, a origem fecha apontando para o destino. */
export async function juntarComandas(destinoId: string, dados: { clientId: string; origemId: string; motivo: string }, autor: Autor) {
  const feito = await ajusteJaFeito(prisma, dados.clientId);
  if (feito?.pedidoId) return pedidoSerializado(feito.pedidoId);
  if (destinoId === dados.origemId) throw invalido("Escolha outra comanda para juntar.");
  let aImprimir: string[] = [];
  const pedidoId = await prisma.$transaction(async (tx) => {
    const ids = await tx.pdvPedido.findMany({ where: { comandaId: { in: [destinoId, dados.origemId] }, status: "ABERTO" }, select: { id: true, comandaId: true } });
    const destinoPedido = ids.find((p) => p.comandaId === destinoId);
    const origemPedido = ids.find((p) => p.comandaId === dados.origemId);
    if (!destinoPedido || !origemPedido) throw conflito("As duas comandas precisam estar abertas.");
    // Mesma ordem de trava em toda operação com dois pedidos.
    const [a, b] = [destinoPedido.id, origemPedido.id].sort();
    const travados = [await travarPedidoAberto(tx, a), await travarPedidoAberto(tx, b)];
    const destino = travados.find((p) => p.id === destinoPedido.id)!;
    const origem = travados.find((p) => p.id === origemPedido.id)!;
    if (pagamentosAprovados(origem.pagamentos).length > 0) throw conflito("A comanda de origem já tem pagamento. Estorne antes de juntar.");
    // Desconto, acréscimo e serviço removido da origem não se transferem: recusar em vez de sumir em silêncio.
    if (origem.descontoTipo || !origem.acrescimoValor.isZero() || origem.taxaServicoRemovida !== destino.taxaServicoRemovida) {
      throw conflito("A comanda de origem tem desconto, acréscimo ou serviço diferente desta. Desfaça esses ajustes antes de juntar.");
    }
    await tx.pdvItemPedido.updateMany({ where: { pedidoId: origem.id }, data: { pedidoId: destino.id, posicao: null } });
    aImprimir = await avisarMudancaDeMesa(tx, {
      chave: dados.clientId, de: origem, para: destino, itens: origem.itens.filter((i) => i.status === "ATIVO").map((i) => ({ ...i, posicao: null })), autor, motivo: dados.motivo,
    });
    await recalcular(tx, origem.id);
    await recalcular(tx, destino.id);
    await tx.pdvPedido.update({ where: { id: origem.id }, data: { status: "CANCELADO", fechadoEm: new Date(), fechadoPorId: autor.userId } });
    await tx.pdvComanda.update({ where: { id: origem.comandaId }, data: { status: "FECHADA", juntadaEmId: destinoId } });
    await tx.pdvComanda.update({ where: { id: destinoId }, data: {
      pessoas: destino.comanda.pessoas + origem.comanda.pessoas, status: "ABERTA",
      // A soma com um padrão não informado não é número de clientes: a tela pergunta de novo.
      pessoasInformadas: destino.comanda.pessoasInformadas && origem.comanda.pessoasInformadas,
    } });
    await registrarAjuste(tx, {
      clientId: dados.clientId, tipo: "JUNCAO", pedidoId: destino.id, turnoId: destino.turnoId, motivo: dados.motivo,
      detalhe: { origemComanda: origem.comandaId, origemPedido: origem.id, itensMovidos: origem.itens.length },
    }, autor);
    return destino.id;
  });
  imprimirEmSegundoPlano(aImprimir);
  return pedidoSerializado(pedidoId);
}
