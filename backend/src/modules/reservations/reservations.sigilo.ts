// Numa reserva com evento, o sinal é valor do evento: só aparece para quem vê os valores.

type ComSinal = { hasEvent: boolean; deposit: unknown; consumption?: { deposit: number; difference: number } };

/** Sem a permissão, saem o sinal e o "falta receber", que permitiria calculá-lo. */
export function ocultarSinal<T extends ComSinal>(reserva: T, podeVer: boolean) {
  if (!reserva.hasEvent || podeVer) return { ...reserva, depositHidden: false };
  const { consumption } = reserva;
  return {
    ...reserva,
    deposit: null,
    depositHidden: true,
    ...(consumption ? { consumption: { ...consumption, deposit: null, difference: null } } : {}),
  };
}
