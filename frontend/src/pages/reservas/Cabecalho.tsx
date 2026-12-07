// Cabeçalho das telas de Reservas, com o mesmo desenho (e o mesmo CSS) do cabeçalho do Dashboard.
import type { ReactNode } from "react";

import "../dashboard/PeriodBar.css";

type Props = { sobre: string; titulo: string; situacao: ReactNode; children?: ReactNode };

export function Cabecalho({ sobre, titulo, situacao, children }: Props) {
  return (
    <header className="dash-period">
      <div className="dash-period-titles">
        <p className="dash-eyebrow">{sobre}</p>
        <h1 className="dash-period-title">{titulo}</h1>
        <p className="dash-period-status">{situacao}</p>
      </div>
      {children && <div className="dash-period-controls">{children}</div>}
    </header>
  );
}
