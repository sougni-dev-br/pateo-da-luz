import { Folha, Janela, type SobrepostaProps } from "./Sobreposta";
import { useCelular } from "./useCelular";

/** Folha no celular, janela no tablet e no PC. */
export function Painel(props: SobrepostaProps) {
  return useCelular() ? <Folha {...props} /> : <Janela {...props} />;
}
