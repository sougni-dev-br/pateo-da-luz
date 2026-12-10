// Um turno do Caixa Operacional Diário. Crédito e débito vêm separados desde que o sync do
// Agile passou a gravá-los por turno; os dias de antes só têm o "Cartão" junto, e a tela
// mostra assim em vez de inventar uma divisão.

export type TurnoCaixa = {
  cash: string;
  pix: string;
  card: string;
  credit: string;
  debit: string;
  cartaoSeparado: boolean;
  ticket: string;
  service: string;
  tcs: string;
};

type Valor = string | number | null | undefined;

export function turnoVazio(): TurnoCaixa {
  return { cash: "", pix: "", card: "", credit: "", debit: "", cartaoSeparado: true, ticket: "", service: "", tcs: "" };
}

function texto(valor: Valor): string {
  return valor == null ? "" : String(valor);
}

function numero(valor: string): number {
  const n = Number(valor);
  return Number.isFinite(n) ? n : 0;
}

export function turnoDoLancamento(entry: object, numeroTurno: 1 | 2): TurnoCaixa {
  const dados = entry as Record<string, Valor>;
  const campo = (nome: string) => dados[`shift${numeroTurno}${nome}`];
  const credito = campo("Credit");
  const debito = campo("Debit");
  return {
    cash: texto(campo("Cash")),
    pix: texto(campo("Pix")),
    card: texto(campo("Card")),
    credit: texto(credito),
    debit: texto(debito),
    cartaoSeparado: credito != null || debito != null,
    ticket: texto(campo("Ticket")),
    service: texto(campo("Service")),
    tcs: texto(campo("Tcs"))
  };
}

export function totalDoTurno(turno: TurnoCaixa): number {
  const cartao = turno.cartaoSeparado ? numero(turno.credit) + numero(turno.debit) : numero(turno.card);
  return numero(turno.cash) + numero(turno.pix) + cartao + numero(turno.ticket) + numero(turno.service) + numero(turno.tcs);
}
