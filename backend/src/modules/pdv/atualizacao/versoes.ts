const FORMATO = /^(\d+)\.(\d+)\.(\d+)$/;

export const ehVersao = (texto: string) => FORMATO.test(texto);

/** Negativo se `a` é anterior a `b`, zero se são a mesma, positivo se é posterior. */
export function compararVersoes(a: string, b: string): number {
  const partes = (texto: string) => {
    const achado = FORMATO.exec(texto);
    if (!achado) throw new Error(`Versão inválida: "${texto}".`);
    return achado.slice(1).map(Number);
  };
  const [x, y] = [partes(a), partes(b)];
  return x[0] - y[0] || x[1] - y[1] || x[2] - y[2];
}
