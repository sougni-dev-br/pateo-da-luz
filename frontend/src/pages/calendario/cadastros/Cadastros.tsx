import { ArrowLeft } from "lucide-react";

import { Button, Tabs } from "../../../design-system";
import { Categorias } from "./Categorias";
import { Datas } from "./Datas";

export type AbaDoCadastro = "categorias" | "datas";
const ABAS = [{ value: "categorias", label: "Categorias" }, { value: "datas", label: "Datas comemorativas" }];

export function Cadastros({ aba, aoTrocar, aoVoltar }: { aba: AbaDoCadastro; aoTrocar: (aba: AbaDoCadastro) => void; aoVoltar: () => void }) {
  return (
    <div className="cal-pagina">
      <header className="cal-cadastro-cabeca">
        <div>
          <p className="cal-turno">Visão geral · Calendário</p>
          <h1>Configurar o Calendário</h1>
        </div>
        <Button variant="secondary" size="sm" leadingIcon={<ArrowLeft size={16} />} onClick={aoVoltar}>Voltar ao mês</Button>
      </header>
      <Tabs tabs={ABAS} value={aba} onChange={(v) => aoTrocar(v as AbaDoCadastro)} />
      {aba === "categorias" ? <Categorias /> : <Datas />}
    </div>
  );
}
