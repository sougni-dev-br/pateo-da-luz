// Reservas → Agenda → Configurações (só para quem administra o módulo).
import { useCallback } from "react";

import { getConfiguracaoDeReservas } from "../../api/reservations";
import { CadastroDeReservas } from "./CadastroDeReservas";
import { FalhaDeCarga } from "./FalhaDeCarga";
import { RegrasDosTurnos } from "./RegrasDosTurnos";
import { useCarga } from "./useCarga";
import "./reservas.css";

export function ConfiguracoesReservas() {
  const carregar = useCallback(() => getConfiguracaoDeReservas(), []);
  const { dados, erro, recarregar } = useCarga(carregar);
  const falha = erro && <FalhaDeCarga mensagem={erro} onTentar={recarregar} />;
  if (!dados) return falha || <p className="rs-sub" role="status">Carregando…</p>;

  return (
    <div className="rs-config">
      {falha}
      <RegrasDosTurnos configuracao={dados} onGravou={recarregar} />
      <CadastroDeReservas titulo="Tipos de reserva" novo="Novo tipo" cadastro="types" itens={dados.types} onGravou={recarregar} />
      <CadastroDeReservas titulo="Ambientes" novo="Novo ambiente" cadastro="areas" itens={dados.areas} onGravou={recarregar} />
      <CadastroDeReservas titulo="Como o cliente conheceu" novo="Nova origem" cadastro="sources" itens={dados.sources} onGravou={recarregar} />
    </div>
  );
}
