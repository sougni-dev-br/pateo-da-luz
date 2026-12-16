// Pessoas do PDV (fase A1, docs/PDV_A1_SEPARACAO_PLANO.md §4.1, §4.2 e §8.3): quem usa o PDV, se está ativa e o que
// pode. A permissão é a do papel e dos ajustes da pessoa, nas tabelas do PDV; o ERP só diz se a conta ligada a ela foi
// desligada. O código nunca supõe que o id da pessoa seja o id do usuário do ERP: o vínculo é `usuarioErpId`.
import { prisma } from "../../config/database.js";
import { confereOProprio } from "./caixa.regra.js";
import { ponte } from "./erp/ponte.js";
import {
  acoesDaLinha, CHAVES_PDV, pode, permissoesEfetivas, regraDaRota, type AcaoPdv, type ChavePdv, type MapaDePermissoes,
} from "./permissoes.js";

export type PessoaDoPdv = { id: string; nome: string; ativo: boolean; usuarioErpId: string | null };

const CAMPOS = { id: true, nome: true, ativo: true, usuarioErpId: true } as const;

export const CODIGO_SEM_PERMISSOES = "PDV_SEM_PERMISSOES";
export const SEM_PERMISSOES = "As permissões do PDV ainda não foram configuradas. Peça a quem fez a atualização para rodar o script de papéis.";
export const CONTA_SEM_PESSOA = "Sua conta do ERP não está ligada a uma pessoa do PDV. Peça ao gestor para vincular em Cadastros do PDV › Pessoas e papéis.";

const nada = (): MapaDePermissoes => permissoesEfetivas(null, {});

/** Ativo efetivo: ativa no PDV e, se ligada a uma conta do ERP, a conta não foi desligada. Sem ERP, vale o PDV. */
export async function ativoEfetivo(pessoa: Pick<PessoaDoPdv, "ativo" | "usuarioErpId">) {
  if (!pessoa.ativo) return false;
  if (!pessoa.usuarioErpId) return true;
  return (await ponte().usuarioAtivo(pessoa.usuarioErpId)) !== false;
}

/** O mesmo, em lote: uma consulta ao ERP para todas as pessoas ligadas. */
async function ativosEmLote<T extends Pick<PessoaDoPdv, "ativo" | "usuarioErpId">>(pessoas: T[]): Promise<Array<T & { ativoEfetivo: boolean }>> {
  const ligadas = pessoas.flatMap((p) => (p.ativo && p.usuarioErpId ? [p.usuarioErpId] : []));
  const ativosNoErp = ponte().temErp && ligadas.length
    ? new Set((await ponte().usuarios(ligadas, { soAtivos: true })).map((u) => u.id))
    : null;
  return pessoas.map((p) => ({
    ...p,
    ativoEfetivo: p.ativo && (!p.usuarioErpId || !ativosNoErp || ativosNoErp.has(p.usuarioErpId)),
  }));
}

export async function pessoa(id: string): Promise<PessoaDoPdv | null> {
  return prisma.pdvPessoa.findUnique({ where: { id }, select: CAMPOS });
}

/** A pessoa ligada a esta conta do ERP, ou null. */
export async function pessoaDaConta(usuarioErpId: string): Promise<PessoaDoPdv | null> {
  return prisma.pdvPessoa.findUnique({ where: { usuarioErpId }, select: CAMPOS });
}

/**
 * As pessoas destes ids, em ordem de nome, com o ativo efetivo em `ativo`. `soAtivas` deixa de fora as desligadas
 * (no PDV ou na conta do ERP). É o que nomes de relatório, grade e listas usam.
 */
export async function pessoas(ids: string[], { soAtivas = false } = {}): Promise<Array<{ id: string; nome: string; ativo: boolean }>> {
  if (!ids.length) return [];
  const lidas = await prisma.pdvPessoa.findMany({ where: { id: { in: [...new Set(ids)] } }, select: CAMPOS, orderBy: [{ nome: "asc" }, { id: "asc" }] });
  const comAtivo = await ativosEmLote(lidas);
  return comAtivo.filter((p) => !soAtivas || p.ativoEfetivo).map((p) => ({ id: p.id, nome: p.nome, ativo: p.ativoEfetivo }));
}

/** Todas as pessoas ativas de verdade, em ordem de nome. */
export async function pessoasAtivas() {
  const lidas = await prisma.pdvPessoa.findMany({ where: { ativo: true }, select: CAMPOS, orderBy: [{ nome: "asc" }, { id: "asc" }] });
  return (await ativosEmLote(lidas)).filter((p) => p.ativoEfetivo).map((p) => ({ id: p.id, nome: p.nome, ativo: true }));
}

/** O que a pessoa pode, lido das tabelas do PDV, sem olhar se está ativa. Pessoa que não existe: nada. */
export async function permissoesGravadas(pessoaId: string): Promise<MapaDePermissoes> {
  const lida = await prisma.pdvPessoa.findUnique({
    where: { id: pessoaId }, select: { papel: { select: { tudo: true, ativo: true, permissoes: true } }, permissoes: true },
  });
  if (!lida) return nada();
  const papel = lida.papel?.ativo
    ? { tudo: lida.papel.tudo, permissoes: Object.fromEntries(lida.papel.permissoes.map((l) => [l.chave, acoesDaLinha(l)])) }
    : null;
  return permissoesEfetivas(papel, Object.fromEntries(lida.permissoes.map((l) => [l.chave, acoesDaLinha(l)])));
}

/** O que a pessoa pode agora: desligada (no PDV ou na conta do ERP) não pode nada. */
export async function permissoesDaPessoa(pessoaId: string): Promise<MapaDePermissoes> {
  const lida = await pessoa(pessoaId);
  if (!lida || !(await ativoEfetivo(lida))) return nada();
  return permissoesGravadas(pessoaId);
}

/** Pessoa ativa com a permissão. */
export async function temPermissao(pessoaId: string, chave: ChavePdv, acao: AcaoPdv) {
  return pode(await permissoesDaPessoa(pessoaId), chave, acao);
}

/** A rota `/pdv/...` é liberada para a pessoa? Mesma regra de rota para o login do ERP e para o aparelho. */
export async function liberaRota(pessoaId: string, caminho: string, metodo: string) {
  const regra = regraDaRota(caminho, metodo);
  return Boolean(regra && (await temPermissao(pessoaId, regra.chave, regra.acao)));
}

const ENCERRAR_TURNO = /^\/pdv\/turno\/([^/]+)\/encerrar$/i;
const CONFERIR_CAIXA = /^\/pdv\/turno\/caixas\/([^/]+)\/conferir$/i;

/**
 * "Quem abriu o turno também fecha": encerrar as vendas pede conferir caixa, mas quem abriu este turno e pode abrir
 * (pdv-turno, criar) encerra o próprio sem conferir. Só vale para esta rota e para o turno que a pessoa abriu;
 * a decisão é por permissão e por ter aberto, nunca por cargo.
 */
export async function abriuOTurnoEPodeFechar(pessoaId: string, caminho: string, metodo: string) {
  if (metodo.toUpperCase() !== "POST") return false;
  const rota = caminho.replace(/\/+$/, "");
  const encerrar = ENCERRAR_TURNO.exec(rota);
  const conferir = CONFERIR_CAIXA.exec(rota);
  if (!(encerrar || conferir) || !(await temPermissao(pessoaId, "pdv-turno", "create"))) return false;
  const config = await prisma.pdvConfiguracao.findUnique({ where: { id: "unica" }, select: { quemFechaOCaixa: true } });
  const regra = config?.quemFechaOCaixa ?? "ABRIU_FECHA";
  if (conferir) {
    const caixa = await prisma.pdvCaixa.findUnique({ where: { id: conferir[1] }, select: { responsavelId: true } });
    return caixa !== null && confereOProprio(regra, caixa, pessoaId);
  }
  if (regra === "SEPARADO") return false;
  const turno = await prisma.turnoCaixa.findUnique({ where: { id: encerrar![1] }, select: { abertoPorId: true } });
  return turno?.abertoPorId === pessoaId;
}

/** Enquanto não houver papel nenhum (o script de papéis não rodou), o PDV recusa as rotas com um aviso claro (R-A1-7). */
export async function permissoesConfiguradas() {
  return (await prisma.pdvPapel.count({ where: { ativo: true } })) > 0;
}

/** `GET /pdv/eu`: a própria pessoa, o papel e o que pode no PDV. Nunca traz senha nem hash. */
export async function eu(pessoaId: string, contaDoErpId: string | null) {
  const lida = await prisma.pdvPessoa.findUniqueOrThrow({ where: { id: pessoaId }, select: { ...CAMPOS, papel: { select: { id: true, nome: true } } } });
  const permissoes = await permissoesDaPessoa(pessoaId);
  return {
    pessoa: { id: lida.id, nome: lida.nome },
    papel: lida.papel,
    contaDoErpId,
    permissoes: Object.fromEntries(CHAVES_PDV.map((chave) => [chave, permissoes[chave]])) as MapaDePermissoes,
  };
}
