export class ErroDeReserva extends Error {
  constructor(readonly status: 400 | 403 | 404 | 409, message: string) {
    super(message);
  }
}

export const NAO_ENCONTRADA = "Reserva não encontrada.";
export const ANONIMIZADA = "O cliente desta reserva foi anonimizado: ela não pode ser alterada.";
export const MUDOU_NO_CAMINHO = "Esta reserva foi alterada por outra pessoa. Atualize a tela e tente de novo.";
