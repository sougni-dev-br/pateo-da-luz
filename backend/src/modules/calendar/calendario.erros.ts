export class ErroDoCalendario extends Error {
  constructor(public readonly status: number, message: string) {
    super(message);
  }
}

export const ANOTACAO_NAO_ENCONTRADA = "Anotação não encontrada.";

export type Autor = { userId: string; ipAddress: string | null; userAgent: string };
