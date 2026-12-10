import type { ConciliacaoSalao } from "../../api/client";
import { Alert } from "../../design-system";
import { formatDate } from "../../utils/format";
import { avisoDaConciliacao } from "./conciliacao";

/**
 * Conferência do faturamento do Salão contra as vendas do Agile, dia a dia. Tudo batendo vira
 * uma linha discreta; dia que não bate vira aviso com a explicação de cada dia. Só leitura:
 * corrige-se na origem e o sync refaz a linha.
 */
export function ConciliacaoDoSalao({ conciliacao }: { conciliacao: ConciliacaoSalao | null }) {
  const aviso = avisoDaConciliacao(conciliacao);
  if (!aviso) return null;
  if (aviso.tom === "ok") return <p className="fatsalao-nota">{aviso.titulo}</p>;
  return (
    <Alert tone={aviso.tom}>
      <strong>{aviso.titulo}</strong>
      <ul className="fatsalao-conciliacao">
        {aviso.dias.map((dia) => (
          <li key={dia.data}>
            <strong>{formatDate(dia.data)}</strong>: {dia.mensagens.join(" ")}
          </li>
        ))}
      </ul>
    </Alert>
  );
}
