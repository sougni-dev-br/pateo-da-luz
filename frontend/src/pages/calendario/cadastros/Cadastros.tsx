import { ArrowLeft } from "lucide-react";

import { Button, Tabs } from "../../../design-system";
import type { Saida } from "../useRetidoAoVoltar";
import { abasPermitidas, ABAS, type AbaDoCadastro } from "./abas";
import { Acessos } from "./Acessos";
import { Categorias } from "./Categorias";
import { Datas } from "./Datas";
import { Grupos } from "./Grupos";

export { abasPermitidas, type AbaDoCadastro };

type Props = { aba: AbaDoCadastro; permitidas: AbaDoCadastro[]; saida: Saida; aoTrocar: (aba: AbaDoCadastro) => void; aoVoltar: () => void };

export function Cadastros({ aba, permitidas, saida, aoTrocar, aoVoltar }: Props) {
  return (
    <div className="cal-pagina">
      <header className="cal-cadastro-cabeca">
        <div>
          <p className="cal-turno">Visão geral · Calendário</p>
          <h1>Configurar o Calendário</h1>
        </div>
        <Button variant="secondary" size="sm" leadingIcon={<ArrowLeft size={16} />} onClick={aoVoltar}>Voltar ao mês</Button>
      </header>
      <Tabs tabs={ABAS.filter((a) => permitidas.includes(a.value))} value={aba} onChange={(v) => aoTrocar(v as AbaDoCadastro)} />
      {aba === "categorias" ? <Categorias saida={saida} /> : aba === "datas" ? <Datas saida={saida} /> : aba === "grupos" ? <Grupos saida={saida} /> : <Acessos saida={saida} />}
    </div>
  );
}
