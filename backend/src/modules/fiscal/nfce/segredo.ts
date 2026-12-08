// Esconde segredos (chave privada, CSC) de JSON.stringify e console/logger: um log do objeto mostra "[protegido]".
import { inspect } from "node:util";

const PROTEGIDO = "[protegido]";

export function protegerSegredo<T extends object>(valor: T): T {
  Object.defineProperty(valor, "toJSON", { value: () => PROTEGIDO, enumerable: false });
  Object.defineProperty(valor, inspect.custom, { value: () => PROTEGIDO, enumerable: false });
  return valor;
}
