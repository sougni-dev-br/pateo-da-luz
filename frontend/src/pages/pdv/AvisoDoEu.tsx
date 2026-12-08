import { Alert, Button } from "../../design-system";
import type { ErroDoEu } from "./useEuNoPdv";

/** Mostrado no lugar da tela quando o PDV não reconhece a conta (sem pessoa, pessoa desligada, troca de senha). */
export function AvisoDoEu({ erro, aoTentarDeNovo }: { erro: ErroDoEu; aoTentarDeNovo: () => void }) {
  if (erro.codigo) return <Alert tone="warning">{erro.mensagem}</Alert>;
  return (
    <Alert tone="error">
      Não foi possível saber o que você pode fazer no PDV: {erro.mensagem}{" "}
      <Button size="sm" variant="secondary" onClick={aoTentarDeNovo}>Tentar de novo</Button>
    </Alert>
  );
}
