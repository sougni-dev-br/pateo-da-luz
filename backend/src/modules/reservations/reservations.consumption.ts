import { Prisma } from "@prisma/client";

// Contas do consumo da mesa. Só registro: não alimenta Caixa, Faturamento nem DRE.

const CENTAVOS = 2;
const emCentavos = (v: Prisma.Decimal) => v.toDecimalPlaces(CENTAVOS, Prisma.Decimal.ROUND_HALF_UP);

export const subtotalDe = (quantidade: number, precoUnitario: number) => emCentavos(new Prisma.Decimal(quantidade).times(precoUnitario));

export const somar = (valores: Prisma.Decimal[]) => valores.reduce((soma, v) => soma.plus(v), new Prisma.Decimal(0));

export const porPessoa = (total: Prisma.Decimal, pessoas: number | null) => (pessoas ? emCentavos(total.dividedBy(pessoas)).toNumber() : null);

type Lancado = {
  actualPeople: number | null;
  pdvSaleRef: string | null;
  depositAmount?: Prisma.Decimal | null;
  consumptionItems: Array<{ dishId: string | null; description: string; quantity: Prisma.Decimal; unitPrice: Prisma.Decimal; subtotal: Prisma.Decimal }>;
  payments: Array<{ paymentMethodId: string | null; methodLabel: string; amount: Prisma.Decimal }>;
};

export function resumoDoConsumo({ actualPeople, pdvSaleRef, depositAmount, consumptionItems, payments }: Lancado) {
  const total = somar(consumptionItems.map((i) => i.subtotal));
  const pago = somar(payments.map((p) => p.amount));
  // O sinal já entrou antes da mesa: não é pagamento do fechamento, mas abate o que falta receber.
  const sinal = depositAmount ?? new Prisma.Decimal(0);
  return {
    items: consumptionItems.map((i) => ({
      dishId: i.dishId, description: i.description, quantity: i.quantity.toNumber(), unitPrice: i.unitPrice.toNumber(), subtotal: i.subtotal.toNumber(),
    })),
    payments: payments.map((p) => ({ paymentMethodId: p.paymentMethodId, methodLabel: p.methodLabel, amount: p.amount.toNumber() })),
    total: total.toNumber(),
    deposit: sinal.toNumber(),
    paidTotal: pago.toNumber(),
    difference: total.minus(sinal).minus(pago).toNumber(),
    perPerson: consumptionItems.length ? porPessoa(total, actualPeople) : null,
    pdvSaleRef,
  };
}
