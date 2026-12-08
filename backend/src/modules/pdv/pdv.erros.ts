import { Prisma } from "@prisma/client";

export class ErroDoPdv extends Error {
  constructor(public readonly status: number, message: string) {
    super(message);
  }
}

/** Sessão de terminal validada para a requisição (cabeçalho X-Pdv-Sessao). */
export type SessaoDoAutor = { id: string; terminalId: string; turnoId: string };

/**
 * Quem faz a ação. `userId` é sempre a pessoa do PDV que fez (vira operadorId); `contaLogadaId` é a conta do ERP
 * da requisição, quando a ação veio pelo /pdv do ERP (forma LOGIN), e só serve para `usuarioSessaoId`.
 */
export type Autor = {
  userId: string;
  ipAddress: string | null;
  userAgent: string;
  forma?: "LOGIN" | "SENHA_PDV";
  contaLogadaId?: string | null;
  /** A pessoa do PDV ligada à conta logada (pelo vínculo, nunca supondo ids iguais): a autoaprovação compara pessoas. */
  pessoaDaContaLogadaId?: string | null;
  /** Aparelho pareado de onde veio a ação (forma SENHA_PDV). */
  aparelhoId?: string | null;
  sessao?: SessaoDoAutor | null;
};

/** No aparelho a sessão é do aparelho (quem lança vem da identificação); no ERP, da pessoa logada. */
export const sessaoEhDoAutor = (sessao: { operadorId: string | null; aparelhoId: string | null }, autor: Autor) =>
  autor.aparelhoId ? sessao.aparelhoId === autor.aparelhoId : !sessao.aparelhoId && sessao.operadorId === autor.userId;

export const naoEncontrado = (oque: string) => new ErroDoPdv(404, `${oque} não encontrado(a).`);
export const conflito = (mensagem: string) => new ErroDoPdv(409, mensagem);
export const invalido = (mensagem: string) => new ErroDoPdv(422, mensagem);

export const violouUnico = (erro: unknown) =>
  erro instanceof Prisma.PrismaClientKnownRequestError && erro.code === "P2002";

/**
 * Escrita idempotente: se o clientId já foi gravado, devolve o que existe; senão cria.
 * Duas requisições iguais ao mesmo tempo: a segunda bate no índice único e relê.
 */
export async function idempotente<T>(buscar: () => Promise<T | null>, criar: () => Promise<T>): Promise<T> {
  const existente = await buscar();
  if (existente) return existente;
  try {
    return await criar();
  } catch (erro) {
    if (!violouUnico(erro)) throw erro;
    const depois = await buscar();
    if (depois) return depois;
    throw erro;
  }
}
