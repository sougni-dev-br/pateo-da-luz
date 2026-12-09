// Cancelamento por substituição (evento 110112) da nota ORIGINAL que a SEFAZ autorizou sem a resposta chegar, quando a
// venda também saiu em contingência (contingencia.service.ts → ocorrência ORIGINAL_AUTORIZADA_NA_CONTINGENCIA).
//   1. confere as duas notas (conferirSubstituicao) e monta, assina e valida o evento, fora de transação;
//   2. envia à SEFAZ; registrado: a original vira CANCELADA, com o procEventoNFe, numa transação curta.
// A conta e os pagamentos NÃO mudam: a nota da conta é a contingência, que segue autorizada. Recusado ou sem resposta,
// nada muda. Só o Caixa chama (nunca a rotina em segundo plano): é um ato fiscal e o usuário precisa ver o que foi enviado.
import type { NotaFiscal } from "@prisma/client";

import { prisma } from "../../../config/database.js";
import { conflito, ErroDoPdv, naoEncontrado, type Autor } from "../../pdv/pdv.erros.js";
import { validarSupervisor, type Autorizacao } from "../../pdv/supervisao.service.js";
import { copiarTrilhaParaErp, registrarNaTrilha } from "../../pdv/trilha.service.js";
import { gerarEventoSubstituicao, SubstituicaoInviavel } from "../nfce/evento-substituicao.js";
import { JustificativaInvalida } from "../nfce/evento.js";
import { XmlForaDoSchema } from "../nfce/nota.js";
import { NotaSemResumo, resumirNota } from "../nfce/resumo-nota.js";
import { enviarEvento, FalhaDeComunicacao, montarProcEvento } from "../sefaz.js";
import { transporteDoAmbiente } from "../sefaz-simulada.js";
import { comprimir, credenciais, emitenteParaEmitir, eventoDaNota, umaPorConta, xmlDe } from "./emissao.service.js";

export type SubstituicaoFeita = { situacao: "CANCELADA"; protocolo: string; numeroDaContingencia: number };

/** Justificativa fixa e verdadeira: o motivo é sempre o mesmo (TJust, 15 a 255 caracteres). */
const justificativaDaDuplicidade = (numeroDaContingencia: number) =>
  `Nota emitida em duplicidade, substituida pela contingencia numero ${numeroDaContingencia}`;
/** Respostas em que a SEFAZ tem o evento: 135/155 registrado. */
const DUPLICIDADE_DE_EVENTO = 573;

async function carregar(notaId: string) {
  const original = await prisma.notaFiscal.findUnique({ where: { id: notaId } });
  if (!original) throw naoEncontrado("Nota");
  if (original.estado !== "SUBSTITUIDA") throw conflito("Só a nota que ficou duplicada (substituída pela contingência) pode ser cancelada por substituição.");
  if (!original.autorizadaEm || !original.protocolo) throw conflito("A SEFAZ ainda não confirmou que autorizou esta nota: a rotina precisa consultá-la antes.");
  if (await prisma.fiscalOcorrencia.count({ where: { notaId, tipo: "ORIGINAL_AUTORIZADA_NA_CONTINGENCIA" } }) === 0) {
    throw conflito("Esta nota não está na lista de duplicidades a cancelar.");
  }
  const contingencia = await prisma.notaFiscal.findFirst({ where: { substituiNotaId: original.id, tipoEmissao: "CONTINGENCIA_OFFLINE" }, orderBy: { createdAt: "desc" } });
  if (!contingencia || contingencia.estado !== "AUTORIZADA") throw conflito("A nota substituta (contingência) ainda não foi autorizada pela SEFAZ.");
  return { original, contingencia };
}

async function enviar(original: NotaFiscal, contingencia: NotaFiscal, autor: Autor) {
  const emitente = await emitenteParaEmitir(prisma);
  const { credencial } = await credenciais(prisma, emitente, false);
  let gerado;
  try {
    gerado = await gerarEventoSubstituicao(
      {
        chave: original.chave, chaveSubstituta: contingencia.chave, cnpjEmitente: emitente.cnpj, ambiente: original.ambiente,
        protocolo: original.protocolo!, justificativa: justificativaDaDuplicidade(contingencia.numero), quando: new Date(),
      },
      original.numero, credencial,
      {
        cancelada: resumirNota(xmlDe(original.xmlAssinadoGz), original.autorizadaEm),
        substituta: resumirNota(xmlDe(contingencia.xmlAssinadoGz), contingencia.autorizadaEm),
      },
    );
  } catch (erro) {
    if (erro instanceof SubstituicaoInviavel) throw conflito(`A SEFAZ recusaria a substituição: ${erro.problemas.join(" ")} Fale com o contador.`);
    if (erro instanceof NotaSemResumo) throw conflito(`Não foi possível ler a nota para conferir a substituição: ${erro.message}`);
    if (erro instanceof JustificativaInvalida) throw new ErroDoPdv(400, erro.message);
    if (erro instanceof XmlForaDoSchema) throw conflito(`O evento não passou na validação oficial: ${erro.erros.slice(0, 3).join(" | ")}`);
    throw erro;
  }
  let r;
  try {
    r = await enviarEvento(gerado.envio, original.ambiente, credencial, transporteDoAmbiente(original.ambiente));
  } catch (erro) {
    if (!(erro instanceof FalhaDeComunicacao)) throw erro;
    await eventoDaNota(prisma, original.id, "ERRO_COMUNICACAO", { xMotivo: `substituição: ${erro.message}`, autorId: autor.userId });
    throw new ErroDoPdv(503, "A SEFAZ não respondeu ao cancelamento por substituição. Nada mudou: tente de novo em instantes.");
  }
  await eventoDaNota(prisma, original.id, "CANCELAMENTO", { cStat: r.cStat, xMotivo: r.xMotivo, xml: r.resposta, autorId: autor.userId, protocolo: "protocolo" in r ? r.protocolo : undefined });
  if (r.situacao === "REGISTRADO") return { procEvento: montarProcEvento(gerado.evento, r.retEvento), protocolo: r.protocolo, registradoEm: r.registradoEm, justificativa: justificativaDaDuplicidade(contingencia.numero) };
  if (r.cStat === DUPLICIDADE_DE_EVENTO) throw conflito("A SEFAZ diz que a substituição já foi registrada. Confira no portal da SEFAZ e avise o contador: o PDV não recupera o arquivo do evento.");
  throw conflito(`A SEFAZ recusou o cancelamento por substituição (${r.cStat}: ${r.xMotivo}). Nada mudou.`);
}

/** Cancela por substituição a nota original que a SEFAZ autorizou sem resposta. Uma por vez por conta. */
export async function cancelarPorSubstituicao(notaId: string, autor: Autor, autorizacao: Autorizacao): Promise<SubstituicaoFeita> {
  const antes = await carregar(notaId);
  // Ato fiscal que não se desfaz: sempre com um supervisor (outra pessoa, com PIN), como o cancelamento comum.
  const supervisorId = await validarSupervisor(autorizacao, autor);
  return umaPorConta(antes.original.parteId ?? antes.original.pedidoId, async () => {
    const { original, contingencia } = await carregar(notaId);
    const registro = await enviar(original, contingencia, autor);
    try {
      await prisma.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT "id" FROM "NotaFiscal" WHERE "id" = ${original.id} FOR UPDATE`;
        const atual = await tx.notaFiscal.findUniqueOrThrow({ where: { id: original.id }, select: { estado: true } });
        if (atual.estado !== "SUBSTITUIDA") return;
        await tx.notaFiscal.update({
          where: { id: original.id },
          data: {
            estado: "CANCELADA", xJust: registro.justificativa, canceladaEm: registro.registradoEm, protocoloCancelamento: registro.protocolo,
            xmlCancelamentoGz: comprimir(registro.procEvento), canceladaPorId: autor.userId, cancelamentoSupervisorId: supervisorId,
          },
        });
        await registrarNaTrilha(tx, autor, {
          acao: "PDV_CANCELAMENTO_POR_SUBSTITUICAO", entidade: "NotaFiscal", entidadeId: original.id,
          depois: { supervisorId, serie: original.serie, numero: original.numero, chaveSubstituta: contingencia.chave, numeroDaContingencia: contingencia.numero, protocolo: registro.protocolo },
        });
      });
    } catch (erro) {
      console.error(`[nfce] substituição da nota ${original.id} registrada na SEFAZ e não gravada:`, erro instanceof Error ? erro.message : erro);
      throw new ErroDoPdv(503, "A SEFAZ registrou o cancelamento por substituição, mas o PDV não terminou de gravar. Avise o suporte: a SEFAZ já tem o evento.");
    }
    void copiarTrilhaParaErp();
    return { situacao: "CANCELADA" as const, protocolo: registro.protocolo, numeroDaContingencia: contingencia.numero };
  });
}
