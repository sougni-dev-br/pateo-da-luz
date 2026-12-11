// /pdv/relatorios, aberto pelo ERP: a mesma tela do aparelho, com a volta para o início do PDV.
import { useNavigate } from "react-router-dom";

import { PainelDoDia } from "./PainelDoDia";

export function RelatoriosDoPdv() {
  const navigate = useNavigate();
  return <PainelDoDia aoVoltar={() => navigate("/pdv")} />;
}
