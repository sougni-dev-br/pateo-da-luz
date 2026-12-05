// Reservas → Clientes: busca, filtros e lista.
import { UserPlus } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { Link, useLocation, useSearchParams } from "react-router-dom";

import { buscarClientes, getOpcoesDeCliente } from "../../../api/customers";
import { useSession } from "../../../context/SessionContext";
import { Button } from "../../../design-system";
import { hasPermission } from "../../../lib/permissions";
import { FalhaDeCarga } from "../FalhaDeCarga";
import { useCarga } from "../useCarga";
import { ExportarClientes } from "./ExportarClientes";
import { corpoDaBusca, corpoDaExportacao, enderecoDeClientes, lerFiltros, temFiltro, type FiltrosDeClientes } from "./filtros";
import { FiltrosDaLista } from "./FiltrosDaLista";
import { ListaDeClientes } from "./ListaDeClientes";
import { Moldura, SEM_VER_CLIENTES, SemPermissao } from "./PaginaDeClientes";

export function Clientes() {
  const { user } = useSession();
  if (!hasPermission(user, "customers", "view")) return <SemPermissao titulo="Clientes" mensagem={SEM_VER_CLIENTES} />;
  return <Base />;
}

function Base() {
  const { user } = useSession();
  const [params, setParams] = useSearchParams();
  const { state } = useLocation();
  const podeVerReservas = hasPermission(user, "reservations", "view");
  const lidos = lerFiltros(params, state);
  // Sem acesso a Reservas esses filtros não valem: a tela não pode dizer que filtrou.
  const filtros: FiltrosDeClientes = podeVerReservas ? lidos : { ...lidos, inativo: "", faltas: "" };
  const pedido = JSON.stringify(corpoDaBusca(filtros, podeVerReservas));
  const buscar = useCallback((sinal: AbortSignal) => buscarClientes(JSON.parse(pedido), sinal), [pedido]);
  const lista = useCarga(buscar);
  const opcoes = useCarga(getOpcoesDeCliente);

  const mudar = (parte: Partial<FiltrosDeClientes>) => {
    const { params: novos, state: texto } = enderecoDeClientes({ ...filtros, pagina: 1, ...parte });
    setParams(novos, { replace: true, state: texto });
  };
  const total = lista.dados?.total;
  // A paginação continua montada enquanto a próxima página chega: o foco do teclado não se perde.
  const [tamanho, setTamanho] = useState<{ total: number; porPagina: number } | null>(null);
  useEffect(() => {
    if (lista.dados) setTamanho({ total: lista.dados.total, porPagina: lista.dados.pageSize });
  }, [lista.dados]);

  return (
    <Moldura
      titulo="Clientes"
      situacao={total === undefined ? "" : `${total} ${total === 1 ? "cliente" : "clientes"}${temFiltro(filtros) ? " com estes filtros" : ""}`}
      ocupada={lista.carregando && !lista.erro}
      acoes={hasPermission(user, "customers", "create") && (
        <Link className="ds-button ds-button-primary ds-button-md rs-link rs-nova" to="/reservas/clientes/novo">
          <UserPlus size={16} aria-hidden="true" /> Novo cliente
        </Link>
      )}
    >
      <FiltrosDaLista filtros={filtros} origens={opcoes.dados?.sources ?? []} podeVerReservas={podeVerReservas} onMudar={mudar} />
      {hasPermission(user, "customers-export", "view") && (
        <ExportarClientes filtro={corpoDaExportacao(filtros, podeVerReservas)}
          semAutorizados={filtros.aceite === "nao"} vazia={!total} />
      )}
      {opcoes.erro && <FalhaDeCarga mensagem={opcoes.erro} onTentar={opcoes.recarregar} />}
      {lista.erro && <FalhaDeCarga mensagem={lista.erro} onTentar={lista.recarregar} />}
      {!lista.dados && !lista.erro && <p className="rs-sub">Carregando…</p>}
      {lista.dados && lista.dados.items.length === 0 && <p className="rs-vazio">{vazio(lista.dados.total, temFiltro(filtros))}</p>}
      {lista.dados && lista.dados.items.length > 0 && (
        <ListaDeClientes clientes={lista.dados.items} voltar={{ search: params.size ? `?${params}` : "", q: filtros.q, tag: filtros.tag }} />
      )}
      {tamanho && !lista.erro && <Paginas pagina={filtros.pagina} total={tamanho.total} porPagina={tamanho.porPagina} onIr={(pagina) => mudar({ pagina })} />}
    </Moldura>
  );
}

const vazio = (total: number, filtrada: boolean) => {
  if (total > 0) return "Não há clientes nesta página. Volte para a anterior.";
  return filtrada ? "Nenhum cliente com estes filtros." : "Nenhum cliente cadastrado ainda.";
};

function Paginas({ pagina, total, porPagina, onIr }: { pagina: number; total: number; porPagina: number; onIr: (pagina: number) => void }) {
  const ultima = Math.max(1, Math.ceil(total / porPagina));
  if (ultima === 1 && pagina === 1) return null;
  return (
    <nav className="cl-paginas" aria-label="Páginas">
      <Button variant="secondary" disabled={pagina <= 1} onClick={() => onIr(Math.min(pagina - 1, ultima))}>Anterior</Button>
      <span className="rs-sub">Página {pagina} de {ultima}</span>
      <Button variant="secondary" disabled={pagina >= ultima} onClick={() => onIr(pagina + 1)}>Próxima</Button>
    </nav>
  );
}
