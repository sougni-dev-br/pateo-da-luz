// Reservas → Clientes → novo cadastro.
import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Link, useNavigate } from "react-router-dom";

import { criarCliente, getOpcoesDeCliente, type OpcoesDeCliente } from "../../../api/customers";
import type { Canal } from "../../../api/reservations";
import { useSession } from "../../../context/SessionContext";
import { Button, Select } from "../../../design-system";
import { useNavigationGuard } from "../../../lib/navigationGuard";
import { hasPermission } from "../../../lib/permissions";
import { useAvisoAoFechar } from "../avisoAoFechar";
import { FalhaDeCarga } from "../FalhaDeCarga";
import { ROTULO_DO_CANAL } from "../formato";
import { useCarga } from "../useCarga";
import { useGravacao } from "../useGravacao";
import { CamposDoCliente } from "./CamposDoCliente";
import { FalhaNoCadastro } from "./FalhaNoCadastro";
import { dadosParaEnvio, oQueFalta, VALORES_VAZIOS, type ValoresDoCliente } from "./formulario";
import { Moldura, SemPermissao } from "./PaginaDeClientes";

const AVISO_DE_DESCARTE = "O cadastro ainda não foi salvo. Sair e perder?";

export function NovoCliente() {
  const { user } = useSession();
  if (!hasPermission(user, "customers", "create")) {
    return <SemPermissao titulo="Novo cliente" mensagem="Você não tem permissão para cadastrar clientes. Peça acesso ao administrador." />;
  }
  return <Cadastro />;
}

function Cadastro() {
  const opcoes = useCarga(getOpcoesDeCliente);
  const [criado, setCriado] = useState<string | null>(null);
  const [pendente, setPendente] = useState(false);
  const navigate = useNavigate();
  const guardar = pendente && !criado;
  useNavigationGuard(guardar, AVISO_DE_DESCARTE);
  useAvisoAoFechar(guardar);
  const mudouPendencia = useCallback((sim: boolean) => setPendente(sim), []);

  useEffect(() => {
    if (criado) navigate(`/reservas/clientes/${encodeURIComponent(criado)}`, { replace: true });
  }, [criado, navigate]);

  return (
    <Moldura
      sobre="Clientes"
      titulo="Novo cliente"
      situacao="Nome e telefone bastam; o restante é opcional"
      ocupada={!opcoes.dados && !opcoes.erro}
      acoes={<Link className="ds-button ds-button-secondary ds-button-md rs-link" to="/reservas/clientes"
        onClick={(e) => { if (guardar && !window.confirm(AVISO_DE_DESCARTE)) e.preventDefault(); }}>Voltar à lista</Link>}
    >
      {opcoes.erro && <FalhaDeCarga mensagem={opcoes.erro} onTentar={opcoes.recarregar} />}
      {!opcoes.dados && !opcoes.erro && <p className="rs-sub">Carregando…</p>}
      {opcoes.dados && <Formulario opcoes={opcoes.dados} onPendente={mudouPendencia} onCriado={setCriado} />}
    </Moldura>
  );
}

type FormularioProps = { opcoes: OpcoesDeCliente; onPendente: (p: boolean) => void; onCriado: (id: string) => void };

function Formulario({ opcoes, onPendente, onCriado }: FormularioProps) {
  const [valores, setValores] = useState(VALORES_VAZIOS);
  const [aceite, setAceite] = useState(false);
  const [canal, setCanal] = useState<Canal | "">("");
  const { gravando, falha, setFalha, gravar } = useGravacao();
  const pendente = aceite || JSON.stringify(valores) !== JSON.stringify(VALORES_VAZIOS);
  useEffect(() => onPendente(pendente), [pendente, onPendente]);

  const mudar = (parte: Partial<ValoresDoCliente>) => {
    setValores((v) => ({ ...v, ...parte }));
    setFalha(null);
  };
  const salvar = (evento: FormEvent) => {
    evento.preventDefault();
    const falta = oQueFalta(valores, new Date().getFullYear()) ?? (aceite && !canal ? "Escolha o canal em que o cliente autorizou." : null);
    if (falta) {
      setFalha({ mensagem: falta, desatualizada: false });
      return;
    }
    void gravar(
      () => criarCliente({ ...dadosParaEnvio(valores), marketingConsent: aceite, consentChannel: aceite && canal ? canal : null }),
      (cliente) => onCriado(cliente.id),
    );
  };

  return (
    <form className="rs-secao" aria-label="Novo cliente" onSubmit={salvar} noValidate>
      <fieldset className="rs-campos" disabled={gravando}>
        <CamposDoCliente valores={valores} origens={opcoes.sources} onMudar={mudar} />
        <label className="rs-marcar">
          <input type="checkbox" checked={aceite} onChange={(e) => { setAceite(e.target.checked); setFalha(null); }} /> O cliente autorizou receber divulgação
        </label>
        {aceite && (
          <Select label="Canal em que o cliente autorizou" value={canal} onChange={(e) => { setCanal(e.target.value as Canal | ""); setFalha(null); }}
            options={[{ value: "", label: "Escolha" }, ...opcoes.channels.map((c) => ({ value: c, label: ROTULO_DO_CANAL[c] }))]} />
        )}
      </fieldset>
      <FalhaNoCadastro falha={falha} />
      <div className="rs-botoes rs-botoes--fim"><Button type="submit" disabled={gravando}>Cadastrar cliente</Button></div>
    </form>
  );
}
