// Mesas e comandas: mapa, abrir, pedir conta, transferir de mesa e juntar.
import { prisma } from "../../config/database.js";
import { comoTexto } from "../../shared/dinheiro.js";
import { ajusteJaFeito, registrarAjuste } from "./auditoria.service.js";
import { conflito, idempotente, invalido, naoEncontrado, type Autor } from "./pdv.erros.js";
import { pagamentosAprovados, pedidoSerializado, recalcular, travarPedidoAberto, travarTurnoAberto, type Tx } from "./pedido.base.js";
import { configuracao, turnoAberto } from "./turno.service.js";

const ABERTAS = ["ABERTA", "CONTA_PEDIDA"] as const;

/** Status de cada mesa vem das comandas abertas: livre, ocupada ou conta pedida. */
export async function mapa() {
  const [mesas, comandas] = await Promise.all([
    prisma.pdvMesa.findMany({ where: { ativa: true }, orderBy: { numero: "asc" } }),
    prisma.pdvComanda.findMany({
      where: { status: { in: [...ABERTAS] } },
      orderBy: { abertaEm: "asc" },
      include: { pedidos: { where: { status: "ABERTO" }, select: { id: true, total: true, _count: { select: { itens: { where: { status: "ATIVO" } } } } } } },
    }),
  ]);
  const visao = (c: (typeof comandas)[number]) => ({
    id: c.id, numero: c.numero, status: c.status, pessoas: c.pessoas, abertaEm: c.abertaEm,
    pedidoId: c.pedidos[0]?.id ?? null, total: comoTexto(c.pedidos[0]?.total ?? 0), itens: c.pedidos[0]?._count.itens ?? 0,
  });
  return {
    mesas: mesas.map((m) => {
      const daMesa = comandas.filter((c) => c.mesaId === m.id).map(visao);
      const status = daMesa.length === 0 ? "LIVRE" : daMesa.some((c) => c.status === "CONTA_PEDIDA") ? "CONTA_PEDIDA" : "OCUPADA";
      return { id: m.id, numero: m.numero, nome: m.nome, capacidade: m.capacidade, status, comandas: daMesa };
    }),
    avulsas: comandas.filter((c) => !c.mesaId).map(visao),
  };
}

async function proximoNumeroAvulso(tx: Tx) {
  const ultima = await tx.pdvComanda.aggregate({ where: { mesaId: null, status: { in: [...ABERTAS] } }, _max: { numero: true } });
  return (ultima._max.numero ?? 0) + 1;
}

export async function abrirComanda(dados: { clientId: string; mesaId?: string; pessoas: number; sessaoId: string }, autor: Autor) {
  const comanda = await idempotente(
    () => prisma.pdvComanda.findUnique({ where: { clientId: dados.clientId } }),
    () => prisma.$transaction(async (tx) => {
      const turno = await turnoAberto(tx);
      if (!turno) throw conflito("Abra o turno do caixa antes de começar a vender.");
      await travarTurnoAberto(tx, turno.id);
      const sessao = await tx.pdvSessao.findUnique({ where: { id: dados.sessaoId } });
      if (!sessao || sessao.fechadaEm || sessao.turnoId !== turno.id) throw conflito("Sua sessão no terminal não está aberta. Entre no terminal de novo.");
      if (sessao.operadorId !== autor.userId) throw conflito("Esta sessão é de outro operador.");
      let numero: number;
      if (dados.mesaId) {
        const mesa = await tx.pdvMesa.findUnique({ where: { id: dados.mesaId } });
        if (!mesa?.ativa) throw naoEncontrado("Mesa");
        numero = mesa.numero;
      } else {
        // Dois caixas abrindo balcão ao mesmo tempo não pegam o mesmo número.
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('pdv-comanda-balcao'))`;
        numero = await proximoNumeroAvulso(tx);
      }
      const config = await configuracao(tx);
      return tx.pdvComanda.create({
        data: {
          clientId: dados.clientId, mesaId: dados.mesaId ?? null, numero, pessoas: dados.pessoas, abertaPorId: autor.userId,
          pedidos: {
            create: {
              // O pedido herda o clientId da comanda: o reenvio da abertura nunca cria um segundo pedido.
              clientId: `${dados.clientId}:p`, sessaoId: sessao.id, turnoId: turno.id, dataOperacional: turno.dataOperacional,
              taxaServicoPercentual: config.taxaServicoPercentual,
            },
          },
        },
      });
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

export async function pedirConta(comandaId: string) {
  const pedidoId = await prisma.$transaction(async (tx) => {
    const pedido = await pedidoAbertoDaComanda(tx, comandaId);
    await tx.pdvComanda.update({ where: { id: comandaId }, data: { status: "CONTA_PEDIDA" } });
    return pedido.id;
  });
  return pedidoSerializado(pedidoId);
}

export async function alterarPessoas(comandaId: string, pessoas: number) {
  const pedidoId = await prisma.$transaction(async (tx) => {
    const pedido = await pedidoAbertoDaComanda(tx, comandaId);
    await tx.pdvComanda.update({ where: { id: comandaId }, data: { pessoas } });
    return pedido.id;
  });
  return pedidoSerializado(pedidoId);
}

export async function transferirMesa(comandaId: string, dados: { clientId: string; mesaId: string; motivo: string }, autor: Autor) {
  const feito = await ajusteJaFeito(prisma, dados.clientId);
  if (feito?.pedidoId) return pedidoSerializado(feito.pedidoId);
  const pedidoId = await prisma.$transaction(async (tx) => {
    const pedido = await pedidoAbertoDaComanda(tx, comandaId);
    const mesa = await tx.pdvMesa.findUnique({ where: { id: dados.mesaId } });
    if (!mesa?.ativa) throw naoEncontrado("Mesa");
    if (pedido.comanda.mesaId === mesa.id) throw invalido("A comanda já está nesta mesa.");
    await tx.pdvComanda.update({ where: { id: comandaId }, data: { mesaId: mesa.id, numero: mesa.numero } });
    await registrarAjuste(tx, {
      clientId: dados.clientId, tipo: "TRANSFERENCIA_MESA", pedidoId: pedido.id, turnoId: pedido.turnoId, motivo: dados.motivo,
      detalhe: { deMesa: pedido.comanda.mesa?.numero ?? null, paraMesa: mesa.numero },
    }, autor);
    return pedido.id;
  });
  return pedidoSerializado(pedidoId);
}

/** Junta a comanda de origem na de destino: os itens mudam de conta, a origem fecha apontando para o destino. */
export async function juntarComandas(destinoId: string, dados: { clientId: string; origemId: string; motivo: string }, autor: Autor) {
  const feito = await ajusteJaFeito(prisma, dados.clientId);
  if (feito?.pedidoId) return pedidoSerializado(feito.pedidoId);
  if (destinoId === dados.origemId) throw invalido("Escolha outra comanda para juntar.");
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
    await tx.pdvItemPedido.updateMany({ where: { pedidoId: origem.id }, data: { pedidoId: destino.id } });
    await recalcular(tx, origem.id);
    await recalcular(tx, destino.id);
    await tx.pdvPedido.update({ where: { id: origem.id }, data: { status: "CANCELADO", fechadoEm: new Date(), fechadoPorId: autor.userId } });
    await tx.pdvComanda.update({ where: { id: origem.comandaId }, data: { status: "FECHADA", juntadaEmId: destinoId } });
    await tx.pdvComanda.update({ where: { id: destinoId }, data: { pessoas: destino.comanda.pessoas + origem.comanda.pessoas, status: "ABERTA" } });
    await registrarAjuste(tx, {
      clientId: dados.clientId, tipo: "JUNCAO", pedidoId: destino.id, turnoId: destino.turnoId, motivo: dados.motivo,
      detalhe: { origemComanda: origem.comandaId, origemPedido: origem.id, itensMovidos: origem.itens.length },
    }, autor);
    return destino.id;
  });
  return pedidoSerializado(pedidoId);
}
