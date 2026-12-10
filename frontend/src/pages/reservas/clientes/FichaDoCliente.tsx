// Reservas → Clientes → ficha: dados, consentimento, visitas e privacidade.
import { useCallback, useState } from "react";
import { Link, useLocation, useParams } from "react-router-dom";

import { getCliente, getOpcoesDeCliente, type CadastroDoCliente, type ClienteCompleto, type OpcoesDeCliente } from "../../../api/customers";
import { useSession } from "../../../context/SessionContext";
import { Alert } from "../../../design-system";
import { useNavigationGuard } from "../../../lib/navigationGuard";
import { hasPermission } from "../../../lib/permissions";
import { useAvisoAoFechar } from "../avisoAoFechar";
import { FalhaDeCarga } from "../FalhaDeCarga";
import { dataDoInstante } from "../formato";
import { useCarga } from "../useCarga";
import { AnonimizarCliente } from "./AnonimizarCliente";
import { AtividadeDoCliente } from "./AtividadeDoCliente";
import { ConsentimentoDoCliente } from "./ConsentimentoDoCliente";
import { DadosDoCliente } from "./DadosDoCliente";
import { EditarCliente } from "./EditarCliente";
import type { Voltar } from "./ListaDeClientes";
import { Moldura, SEM_VER_CLIENTES, SemPermissao } from "./PaginaDeClientes";

const AVISO_DE_DESCARTE = "Há alterações não salvas neste cliente. Sair e perder?";

export function FichaDoCliente() {
  const { id = "" } = useParams();
  const { user } = useSession();
  if (!hasPermission(user, "customers", "view")) return <SemPermissao titulo="Cliente" mensagem={SEM_VER_CLIENTES} />;
  return <Cliente key={id} id={id} />;
}

/** Volta para a busca de onde veio; quem chegou direto vai para a lista inteira. */
function useVoltar() {
  const { state } = useLocation();
  const [voltar] = useState(() => (state as { voltar?: Voltar } | null)?.voltar);
  return { to: `/reservas/clientes${voltar?.search ?? ""}`, state: voltar ? { q: voltar.q, tag: voltar.tag } : null };
}

function Cliente({ id }: { id: string }) {
  const carregar = useCallback((sinal: AbortSignal) => getCliente(id, sinal), [id]);
  const { dados: cliente, erro, recarregar, substituir } = useCarga(carregar);
  const opcoes = useCarga(getOpcoesDeCliente);
  const [editando, setEditando] = useState(false);
  const [pendente, setPendente] = useState(false);
  const [aviso, setAviso] = useState<string | null>(null);
  const voltar = useVoltar();
  useNavigationGuard(pendente, AVISO_DE_DESCARTE);
  useAvisoAoFechar(pendente);

  const botaoDeVoltar = (
    <Link className="ds-button ds-button-secondary ds-button-md rs-link" to={voltar.to} state={voltar.state}
      onClick={(e) => { if (pendente && !window.confirm(AVISO_DE_DESCARTE)) e.preventDefault(); }}>Voltar à lista</Link>
  );
  if (!cliente) {
    return (
      <Moldura sobre="Clientes" titulo="Cliente" acoes={botaoDeVoltar} ocupada={!erro}>
        {erro ? <FalhaDeCarga mensagem={erro} onTentar={recarregar} /> : <p className="rs-sub">Carregando…</p>}
      </Moldura>
    );
  }
  // A resposta já traz a versão nova; só o registro de consentimento não vem nela (e a edição não o muda).
  const salvou = (gravado: CadastroDoCliente) => {
    setEditando(false);
    setAviso("Cliente atualizado.");
    substituir({ ...gravado, consentLog: cliente.consentLog });
  };

  return (
    <Moldura sobre="Clientes" titulo={cliente.name} acoes={botaoDeVoltar}>
      {erro && <FalhaDeCarga mensagem={erro} onTentar={recarregar} />}
      {opcoes.erro && <FalhaDeCarga mensagem={opcoes.erro} onTentar={opcoes.recarregar} />}
      {editando && opcoes.dados && !cliente.anonymizedAt ? (
        <EditarCliente key={cliente.updatedAt} cliente={cliente} origens={opcoes.dados.sources} onPendente={setPendente}
          onSalvou={salvou} onFechar={() => setEditando(false)} onRecarregar={recarregar} />
      ) : (
        <Secoes cliente={cliente} opcoes={opcoes.dados} aviso={aviso} onRecarregar={recarregar}
          onEditar={() => { setAviso(null); setEditando(true); }}
          onNovo={(novo) => { setAviso(null); substituir(novo); }} />
      )}
    </Moldura>
  );
}

type SecoesProps = {
  cliente: ClienteCompleto; opcoes: OpcoesDeCliente | null; aviso: string | null;
  onEditar: () => void; onNovo: (cliente: ClienteCompleto) => void; onRecarregar: () => void;
};

function Secoes({ cliente, opcoes, aviso, onEditar, onNovo, onRecarregar }: SecoesProps) {
  const { user } = useSession();
  const vivo = !cliente.anonymizedAt;
  const podeEditar = vivo && hasPermission(user, "customers", "edit");
  return (
    <>
      {cliente.anonymizedAt && <Alert tone="info">Este cliente foi anonimizado em {dataDoInstante(cliente.anonymizedAt)}. Os dados pessoais não existem mais.</Alert>}
      <div className="rs-colunas cl-colunas">
        <div className="cl-coluna">
          {vivo && <DadosDoCliente cliente={cliente} aviso={aviso} podeEditar={podeEditar && Boolean(opcoes)} onEditar={onEditar} />}
          <ConsentimentoDoCliente cliente={cliente} canais={opcoes?.channels ?? []} podeEditar={podeEditar} onMudou={onNovo} onRecarregar={onRecarregar} />
        </div>
        <div className="cl-coluna">
          <AtividadeDoCliente key={cliente.anonymizedAt ?? "ativo"} id={cliente.id} podeVerReservas={hasPermission(user, "reservations", "view")} />
          {vivo && hasPermission(user, "customers", "admin") && <AnonimizarCliente id={cliente.id} onAnonimizado={onNovo} onRecarregar={onRecarregar} />}
        </div>
      </div>
    </>
  );
}
