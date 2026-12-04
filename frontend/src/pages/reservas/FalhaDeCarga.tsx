import { Alert, Button } from "../../design-system";

/** Erro de leitura sempre à vista: lista vazia só vale quando a consulta deu certo. */
export function FalhaDeCarga({ mensagem, onTentar }: { mensagem: string; onTentar: () => void }) {
  return (
    <div className="rs-falha">
      <Alert tone="error" role="alert">{mensagem}</Alert>
      <Button variant="secondary" onClick={onTentar}>Tentar de novo</Button>
    </div>
  );
}
