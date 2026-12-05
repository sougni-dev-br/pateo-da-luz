import { useState } from "react";
import { useSession } from "../../context/SessionContext";
import "../../components/avisos/avisos.css";
import { FormularioDeComunicado, type TelaParaLink } from "./FormularioDeComunicado";
import { HistoricoDeComunicados } from "./HistoricoDeComunicados";
import "./comunicados.css";

export function Comunicados({ telas }: { telas: readonly TelaParaLink[] }) {
  const { hasPermission } = useSession();
  const [versao, setVersao] = useState(0);
  const podePublicar = hasPermission("announcements", "create");
  return (
    <div className={podePublicar ? "comunicados" : "comunicados comunicados-so-historico"}>
      {podePublicar && <FormularioDeComunicado telas={telas} onPublicado={() => setVersao((atual) => atual + 1)} />}
      <HistoricoDeComunicados versao={versao} />
    </div>
  );
}
