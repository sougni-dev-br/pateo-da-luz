// Cancelamento da NFC-e (D-F2-6 e plano §7.4). Dentro dos 30 minutos, numa operação só:
//   1. fora de transação: evento 110111 montado, assinado, validado e enviado à SEFAZ;
//   2. registrado pela SEFAZ, uma transação: nota CANCELADA (com o procEventoNFe), conta CANCELADA, pagamentos estornados
//      (só os de caixa ainda aberto; os de caixa entregue viram ocorrência para quem confere) e trilha.
// Recusado pela SEFAZ ou sem resposta, nada muda no PDV. Depois dos 30 minutos o PDV não cancela: registra a ocorrência
// para o contador. Conta dividida (uma nota por parte) ainda não cancela por aqui.
import type { NotaFiscal } from "@prisma/client";

import { prisma } from "../../../config/database.js";
import { ajusteJaFeito, registrarAjuste } from "../../pdv/auditoria.service.js";
import type { Tx } from "../../pdv/pedido.base.js";
import { conflito, ErroDoPdv, naoEncontrado, type Autor } from "../../pdv/pdv.erros.js";
import { validarSupervisor, type Autorizacao } from "../../pdv/supervisao.service.js";
import { registrarNaTrilha } from "../../pdv/trilha.service.js";
import { gerarEventoCancelamento, JustificativaInvalida, justificativaFiscal } from "../nfce/evento.js";
import { XmlForaDoSchema } from "../nfce/nota.js";
import { cancelamentoNaConsulta, consultarNfce, enviarEvento, FalhaDeComunicacao, montarProcEvento } from "../sefaz.js";
import { transporteDoAmbiente } from "../sefaz-simulada.js";
import { comprimir, credenciais, emitenteParaEmitir, eventoDaNota, umaPorConta } from "./emissao.service.js";

export type PedidoDeCancelamento = { clientId: string; justificativa: string; autorizacao: Autorizacao };
export type CancelamentoFeito = { situacao: "CANCELADA"; estornados: number; caixaEntregue: boolean };

/** O cancelamento que a SEFAZ registrou: o arquivo para o contador, o protocolo e a hora. */
type Registro = { procEvento: string; protocolo: string; registradoEm: Date };

const naoCancelavel = (nota: Pick<NotaFiscal, "estado">) =>
  nota.estado === "CANCELADA" ? "Esta nota já está cancelada." : "Só a nota autorizada pode ser cancelada.";

function conferirPrazo(nota: NotaFiscal, agora: Date) {
  if (!nota.prazoCancelamentoAte || nota.prazoCancelamentoAte.getTime() <= agora.getTime()) {
    throw conflito("Passaram os 30 minutos para cancelar esta nota. O PDV não cancela mais: registre a ocorrência para o contador.");
  }
}

/** A nota de uma conta inteira, autorizada e dentro do prazo. A conta dividida (nota por parte) fica para depois. */
async function notaParaCancelar(notaId: string, agora: Date): Promise<NotaFiscal> {
  const nota = await prisma.notaFiscal.findUnique({ where: { id: notaId } });
  if (!nota) throw naoEncontrado("Nota");
  if (nota.estado !== "AUTORIZADA") throw conflito(naoCancelavel(nota));
  if (nota.parteId) throw conflito("Nota de conta dividida: o cancelamento por parte ainda não é feito pelo PDV. Registre a ocorrência para o contador.");
  if (!nota.protocolo) throw conflito("A nota autorizada está sem o protocolo da SEFAZ. Fale com o suporte.");
  conferirPrazo(nota, agora);
  return nota;
}

/** Envia o evento; duplicidade (uma tentativa anterior passou) se resolve pela consulta. Sem registro: erro, nada muda. */
async function registrarNaSefaz(nota: NotaFiscal, justificativa: string, autor: Autor): Promise<Registro> {
  const emitente = await emitenteParaEmitir(prisma);
  const { credencial } = await credenciais(prisma, emitente, false);
  const transporte = transporteDoAmbiente(nota.ambiente);
  let gerado;
  try {
    gerado = await gerarEventoCancelamento(
      { chave: nota.chave, cnpjEmitente: emitente.cnpj, ambiente: nota.ambiente, protocolo: nota.protocolo!, justificativa, quando: new Date() },
      nota.numero, credencial,
    );
  } catch (erro) {
    if (erro instanceof JustificativaInvalida) throw new ErroDoPdv(400, erro.message);
    if (erro instanceof XmlForaDoSchema) throw conflito(`O cancelamento não passou na validação oficial: ${erro.erros.slice(0, 3).join(" | ")}`);
    throw erro;
  }
  let r;
  try {
    r = await enviarEvento(gerado.envio, nota.ambiente, credencial, transporte);
  } catch (erro) {
    if (!(erro instanceof FalhaDeComunicacao)) throw erro;
    await eventoDaNota(prisma, nota.id, "ERRO_COMUNICACAO", { xMotivo: `cancelamento: ${erro.message}`, autorId: autor.userId });
    throw new ErroDoPdv(503, "A SEFAZ não respondeu ao cancelamento. Nada mudou no PDV: tente de novo em instantes.");
  }
  await eventoDaNota(prisma, nota.id, "CANCELAMENTO", { cStat: r.cStat, xMotivo: r.xMotivo, xml: r.resposta, autorId: autor.userId, protocolo: "protocolo" in r ? r.protocolo : undefined });
  if (r.situacao === "REGISTRADO") return { procEvento: montarProcEvento(gerado.evento, r.retEvento), protocolo: r.protocolo, registradoEm: r.registradoEm };
  if (r.situacao === "RECUSADO") throw conflito(`A SEFAZ recusou o cancelamento (${r.cStat}: ${r.xMotivo}). Nada mudou no PDV.`);
  // Duplicidade: a consulta pela chave traz o cancelamento que já estava registrado.
  try {
    const consulta = await consultarNfce(nota.chave, nota.ambiente, credencial, transporte);
    await eventoDaNota(prisma, nota.id, "CONSULTA", { cStat: consulta.cStat, xMotivo: consulta.xMotivo, xml: consulta.resposta, autorId: autor.userId });
    const ja = cancelamentoNaConsulta(consulta.resposta);
    if (ja) return ja;
  } catch (erro) {
    if (!(erro instanceof FalhaDeComunicacao)) throw erro;
  }
  throw new ErroDoPdv(503, "A SEFAZ diz que o cancelamento já foi pedido, mas a consulta não confirmou. Tente de novo em instantes.");
}

/** Estorna os pagamentos de caixa aberto; os de caixa já entregue ficam como estão (quem confere ajusta). */
async function estornarPagamentos(tx: Tx, pedidoId: string) {
  const pagamentos = await tx.pdvPagamento.findMany({ where: { pedidoId, status: "APROVADO" }, select: { id: true, caixaId: true, forma: true, valor: true } });
  const estornados: typeof pagamentos = [];
  const deCaixaEntregue: typeof pagamentos = [];
  for (const p of pagamentos) {
    // Mesmo cuidado do estorno comum: a entrega do caixa espera esta transação.
    const linhas = await tx.$queryRaw<Array<{ status: string }>>`SELECT "status"::text FROM "PdvCaixa" WHERE "id" = ${p.caixaId} FOR SHARE`;
    if (linhas[0]?.status === "ABERTO") {
      await tx.pdvPagamento.update({ where: { id: p.id }, data: { status: "CANCELADO", trocoValor: 0 } });
      estornados.push(p);
    } else {
      deCaixaEntregue.push(p);
    }
  }
  return { estornados, deCaixaEntregue };
}

const resumoDoPagamento = (p: { id: string; forma: string; valor: { toFixed: (n: number) => string }; caixaId: string }) =>
  ({ pagamentoId: p.id, forma: p.forma, valor: p.valor.toFixed(2), caixaId: p.caixaId });

async function aplicarCancelamento(nota: NotaFiscal, registro: Registro, dados: PedidoDeCancelamento, justificativa: string, supervisorId: string, autor: Autor): Promise<CancelamentoFeito> {
  return prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT "id" FROM "PdvPedido" WHERE "id" = ${nota.pedidoId} FOR UPDATE`;
    const atual = await tx.notaFiscal.findUniqueOrThrow({ where: { id: nota.id }, select: { estado: true } });
    if (atual.estado !== "AUTORIZADA") throw conflito(naoCancelavel(atual));
    await tx.notaFiscal.update({
      where: { id: nota.id },
      data: {
        estado: "CANCELADA", xJust: justificativa, canceladaEm: registro.registradoEm, protocoloCancelamento: registro.protocolo,
        xmlCancelamentoGz: comprimir(registro.procEvento), canceladaPorId: autor.userId, cancelamentoSupervisorId: supervisorId,
      },
    });
    const pedido = await tx.pdvPedido.findUniqueOrThrow({ where: { id: nota.pedidoId }, select: { turnoId: true, total: true, status: true } });
    const { estornados, deCaixaEntregue } = await estornarPagamentos(tx, nota.pedidoId);
    await tx.pdvPedido.update({ where: { id: nota.pedidoId }, data: { status: "CANCELADO" } });
    const detalhe = {
      notaId: nota.id, serie: nota.serie, numero: nota.numero, chave: nota.chave, protocoloCancelamento: registro.protocolo,
      contaAntes: pedido.status, estornados: estornados.map(resumoDoPagamento), naoEstornados: deCaixaEntregue.map(resumoDoPagamento),
    };
    if (deCaixaEntregue.length > 0) {
      await tx.fiscalOcorrencia.create({
        data: {
          notaId: nota.id, tipo: "CANCELAMENTO_COM_CAIXA_ENTREGUE", supervisorId, registradaPorId: autor.userId,
          motivo: "Nota cancelada com o caixa do pagamento já entregue: o estorno não foi feito. Ajustar na conferência do caixa.",
          detalhe: { pagamentos: deCaixaEntregue.map(resumoDoPagamento) },
        },
      });
    }
    await registrarAjuste(tx, {
      clientId: dados.clientId, tipo: "CANCELAMENTO_NOTA", pedidoId: nota.pedidoId, turnoId: pedido.turnoId, motivo: justificativa, supervisorId,
      valorAntes: pedido.total, valorDepois: 0, detalhe,
    }, autor);
    return { situacao: "CANCELADA" as const, estornados: estornados.length, caixaEntregue: deCaixaEntregue.length > 0 };
  });
}

/** Cancela a NFC-e da conta em até 30 minutos, com supervisor. Repetir o mesmo clientId devolve o que já foi feito. */
export async function cancelarNota(notaId: string, dados: PedidoDeCancelamento, autor: Autor, agora = new Date()): Promise<CancelamentoFeito> {
  const feito = await ajusteJaFeito(prisma, dados.clientId);
  if (feito) return respostaDoAjuste(feito.detalhe);
  let justificativa: string;
  try {
    justificativa = justificativaFiscal(dados.justificativa);
  } catch (erro) {
    if (erro instanceof JustificativaInvalida) throw new ErroDoPdv(400, erro.message);
    throw erro;
  }
  const inicial = await notaParaCancelar(notaId, agora);
  const supervisorId = await validarSupervisor(dados.autorizacao, autor, agora);
  // Uma ação fiscal por conta de cada vez (a mesma fila da emissão e do reenvio).
  return umaPorConta(inicial.pedidoId, async () => {
    const repetido = await ajusteJaFeito(prisma, dados.clientId);
    if (repetido) return respostaDoAjuste(repetido.detalhe);
    const nota = await notaParaCancelar(notaId, new Date());
    const registro = await registrarNaSefaz(nota, justificativa, autor);
    return aplicarCancelamento(nota, registro, dados, justificativa, supervisorId, autor);
  });
}

function respostaDoAjuste(detalhe: unknown): CancelamentoFeito {
  const d = (detalhe ?? {}) as { estornados?: unknown[]; naoEstornados?: unknown[] };
  return { situacao: "CANCELADA", estornados: d.estornados?.length ?? 0, caixaEntregue: (d.naoEstornados?.length ?? 0) > 0 };
}

// ── Fora do prazo: ocorrência para o contador ───────────────────────────────
export type PedidoDeOcorrencia = { clientId: string; motivo: string; autorizacao: Autorizacao };

/** Pedido de cancelamento depois dos 30 minutos (D-F2-6): o PDV não cancela; registra com motivo e supervisor. */
export async function registrarOcorrencia(notaId: string, dados: PedidoDeOcorrencia, autor: Autor, agora = new Date()) {
  const repetida = await prisma.fiscalOcorrencia.findUnique({ where: { clientId: dados.clientId } });
  if (repetida) return { id: repetida.id, tipo: repetida.tipo };
  const nota = await prisma.notaFiscal.findUnique({ where: { id: notaId } });
  if (!nota) throw naoEncontrado("Nota");
  if (nota.estado !== "AUTORIZADA") throw conflito(naoCancelavel(nota));
  const dentroDoPrazo = !nota.parteId && nota.prazoCancelamentoAte && nota.prazoCancelamentoAte.getTime() > agora.getTime();
  if (dentroDoPrazo) throw conflito("A nota ainda está no prazo de 30 minutos: cancele a nota em vez de registrar a ocorrência.");
  const supervisorId = await validarSupervisor(dados.autorizacao, autor, agora);
  return prisma.$transaction(async (tx) => {
    const ocorrencia = await tx.fiscalOcorrencia.create({
      data: {
        clientId: dados.clientId, notaId, tipo: "CANCELAMENTO_FORA_DO_PRAZO", motivo: dados.motivo, supervisorId, registradaPorId: autor.userId,
        detalhe: { serie: nota.serie, numero: nota.numero, chave: nota.chave, autorizadaEm: nota.autorizadaEm?.toISOString() ?? null, contaDividida: Boolean(nota.parteId) },
      },
    });
    await registrarNaTrilha(tx, autor, {
      acao: "PDV_OCORRENCIA_FISCAL", entidade: "FiscalOcorrencia", entidadeId: ocorrencia.id,
      depois: { tipo: ocorrencia.tipo, notaId, serie: nota.serie, numero: nota.numero, motivo: dados.motivo, supervisorId },
    });
    return { id: ocorrencia.id, tipo: ocorrencia.tipo };
  });
}
