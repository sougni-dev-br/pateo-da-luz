// Reservas → cadastro rápido, pensado para o celular durante o atendimento: telefone, tipo, data,
// turno e pessoas. O resto é opcional.
import { useCallback, useEffect, useRef, useState, type FormEvent, type MouseEvent, type ReactNode } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";

import { ApiError } from "../../api/client";
import { TURNOS, criarReserva, getOpcoesDeReserva, type Canal, type OpcoesDeReserva, type Turno } from "../../api/reservations";
import { useSession } from "../../context/SessionContext";
import { Alert, Button, Select, Textarea, TextField } from "../../design-system";
import { hojeLocalIso } from "../../lib/datas";
import { hasPermission } from "../../lib/permissions";
import { useNavigationGuard } from "../../lib/navigationGuard";
import { Cabecalho } from "./Cabecalho";
import { CamposDeCobranca } from "./CamposDeCobranca";
import { COBRANCA_VAZIA, cobrancaParaEnvio, oQueFaltaNaCobranca, type Cobranca } from "./cobranca";
import { Contador } from "./Contador";
import { FalhaDeCarga } from "./FalhaDeCarga";
import { ROTULO_DO_CANAL, ROTULO_DO_TURNO, diaBr, diaPorExtenso, diaValido, horaInicialDoTurno, novoIdentificador, somarDias, telefonePronto } from "./formato";
import { useClientePeloTelefone } from "./useClientePeloTelefone";
import { mensagemDe, useCarga } from "./useCarga";
import "./reservas.css";

const AVISO_DE_DESCARTE = "A reserva ainda não foi salva. Sair e perder o que foi preenchido?";

export function NovaReserva() {
  const { user } = useSession();
  return (
    <div className="rs-pagina">
      <Cabecalho sobre="Reservas · cadastro rápido" titulo="Nova reserva" situacao="Telefone, tipo, data, turno e pessoas. O resto é opcional." />
      {hasPermission(user, "reservations", "create")
        ? <CarregarOpcoes />
        : <Painel><Alert tone="warning">Você não tem permissão para registrar reservas. Peça acesso ao administrador.</Alert></Painel>}
    </div>
  );
}

const Painel = ({ children, ocupado }: { children: ReactNode; ocupado?: boolean }) => (
  <section className="panel rs-tela rs-form" aria-busy={ocupado}>{children}</section>
);

/** Avisa antes de fechar ou recarregar a página com o formulário preenchido. */
function useAvisoAoFechar(ativo: boolean) {
  useEffect(() => {
    if (!ativo) return;
    const avisar = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = ""; };
    window.addEventListener("beforeunload", avisar);
    return () => window.removeEventListener("beforeunload", avisar);
  }, [ativo]);
}

function CarregarOpcoes() {
  const carregar = useCallback(() => getOpcoesDeReserva(), []);
  const { dados, erro, recarregar } = useCarga(carregar);
  if (erro) return <Painel><FalhaDeCarga mensagem={erro} onTentar={recarregar} /></Painel>;
  if (!dados) return <Painel ocupado><p className="rs-sub">Carregando…</p></Painel>;
  if (!dados.types.length) {
    return (
      <Painel>
        <Alert tone="info">Nenhum tipo de reserva ativo. Quem administra Reservas cadastra os tipos em Agenda → Configurações.</Alert>
        <Link className="ds-button ds-button-secondary ds-button-md rs-link" to="/reservas/agenda">Ir para a agenda</Link>
      </Painel>
    );
  }
  return <Formulario opcoes={dados} />;
}

const INICIO = {
  telefone: "", nome: "", ehWhatsapp: true, origem: "", tipo: "", adultos: 2, pagantes: 0, isentas: 0,
  chegada: "", ambiente: "", canal: "", observacao: "", ...COBRANCA_VAZIA,
};

function Formulario({ opcoes }: { opcoes: OpcoesDeReserva }) {
  const navegar = useNavigate();
  const [params] = useSearchParams();
  const hoje = hojeLocalIso();
  const dataPedida = params.get("data") ?? "";
  const turnoPedido = TURNOS.find((t) => t === params.get("turno"));
  const [campos, setCampos] = useState(INICIO);
  const [data, setData] = useState(diaValido(dataPedida) ? dataPedida : hoje);
  const [turno, setTurno] = useState<Turno>(turnoPedido ?? horaInicialDoTurno());
  const turnoEscolhido = useRef(Boolean(turnoPedido));
  const [erro, setErro] = useState<string | null>(null);
  const [salvando, setSalvando] = useState(false);
  const gravando = useRef(false);
  // O mesmo preenchimento reenviado (sinal fraco, toque duplo) não vira duas reservas.
  const identificador = useRef(novoIdentificador());
  const consulta = useClientePeloTelefone(campos.telefone);
  // 409: o servidor já tem uma reserva deste formulário (a resposta anterior se perdeu no caminho).
  const [conflito, setConflito] = useState(false);
  const dataSemResposta = useRef<string | null>(null);
  const preenchido = (Object.keys(INICIO) as Array<keyof typeof INICIO>).some((campo) => campos[campo] !== INICIO[campo]);
  useNavigationGuard(preenchido, AVISO_DE_DESCARTE);
  useAvisoAoFechar(preenchido);
  const aoVoltar = (e: MouseEvent) => {
    if (salvando || (preenchido && !window.confirm(AVISO_DE_DESCARTE))) e.preventDefault();
  };

  const mudar = <K extends keyof typeof INICIO>(campo: K, valor: (typeof INICIO)[K]) => {
    setCampos((atual) => ({ ...atual, [campo]: valor }));
    setErro(null);
  };
  const mudarCobranca = (parte: Partial<Cobranca>) => {
    setCampos((atual) => ({ ...atual, ...parte }));
    setErro(null);
  };
  const escolherTipo = (id: string) => {
    mudar("tipo", id);
    const sugerido = opcoes.types.find((t) => t.id === id)?.defaultShift;
    if (sugerido && !turnoEscolhido.current) setTurno(sugerido);
  };
  const escolherTurno = (t: Turno) => {
    turnoEscolhido.current = true;
    setTurno(t);
  };

  const oQueFalta = () => {
    if (!telefonePronto(campos.telefone)) return "Informe o telefone completo, com DDD.";
    if (!consulta.cliente && campos.nome.trim().length < 2) {
      return consulta.consultando ? "Ainda estou consultando o telefone. Aguarde um instante ou informe o nome." : "Informe o nome do cliente.";
    }
    if (!campos.tipo) return "Escolha o tipo de reserva.";
    if (!diaValido(data)) return "Informe a data.";
    if (campos.adultos + campos.pagantes + campos.isentas < 1) return "A reserva precisa de pelo menos 1 pessoa.";
    return oQueFaltaNaCobranca(campos, campos.adultos + campos.pagantes, hoje);
  };

  const salvar = async (evento: FormEvent) => {
    evento.preventDefault();
    if (gravando.current) return;
    const falta = oQueFalta();
    if (falta) {
      setErro(falta);
      return;
    }
    gravando.current = true;
    setSalvando(true);
    setErro(null);
    setConflito(false);
    try {
      const cliente = consulta.cliente
        ? { customerId: consulta.cliente.id }
        : { customer: { phone: campos.telefone, name: campos.nome.trim(), isWhatsapp: campos.ehWhatsapp, sourceId: campos.origem || null } };
      const criada = await criarReserva({
        clientRequestId: identificador.current, ...cliente,
        typeId: campos.tipo, date: data, shift: turno,
        adults: campos.adultos, childrenPaid: campos.pagantes, childrenFree: campos.isentas,
        arrivalTime: campos.chegada || null, areaId: campos.ambiente || null,
        channel: (campos.canal || null) as Canal | null, notes: campos.observacao.trim() || null,
        ...cobrancaParaEnvio(campos),
      });
      navegar(`/reservas/agenda?data=${criada.date}`, { state: { salva: criada.code, cliente: criada.customer?.name } });
    } catch (e) {
      if (e instanceof ApiError) setConflito(e.status === 409);
      else dataSemResposta.current = data;
      setErro(mensagemDe(e, "Não consegui salvar a reserva."));
      gravando.current = false;
      setSalvando(false);
    }
  };

  const comOpcaoVazia = (vazio: string, itens: Array<{ id: string; name: string }>) =>
    [{ value: "", label: vazio }, ...itens.map((i) => ({ value: i.id, label: i.name }))];

  return (
    <form className="panel rs-tela rs-form" onSubmit={salvar} noValidate aria-label="Nova reserva">
      <div className="rs-bloco">
        <div className="rs-linha rs-linha--topo">
          <TextField label="Telefone" type="tel" inputMode="tel" autoComplete="off" autoFocus placeholder="(11) 90000-0000"
            value={campos.telefone} onChange={(e) => mudar("telefone", e.target.value)} onBlur={consulta.consultarAgora} />
          {!consulta.cliente && (
            <TextField label="Nome do cliente" autoComplete="off" maxLength={120} value={campos.nome} onChange={(e) => mudar("nome", e.target.value)} />
          )}
        </div>
        <div role="status" aria-live="polite">
          {consulta.cliente && <p className="rs-achado">Cliente já cadastrado: <strong>{consulta.cliente.name}</strong></p>}
          {consulta.novo && <p className="rs-sub">Telefone novo: o cliente será cadastrado junto com a reserva.</p>}
          {consulta.consultando && <p className="rs-sub">Consultando o telefone…</p>}
          {consulta.erro && <p className="rs-aviso">{consulta.erro}{consulta.recusado ? "" : " Você pode continuar: informe o nome."}</p>}
        </div>
        {!consulta.cliente && (
          <div className="rs-linha">
            <Select label="Como conheceu" value={campos.origem} onChange={(e) => mudar("origem", e.target.value)}
              options={comOpcaoVazia("Não informado", opcoes.sources)} />
            <label className="rs-marcar">
              <input type="checkbox" checked={campos.ehWhatsapp} onChange={(e) => mudar("ehWhatsapp", e.target.checked)} />
              Este número tem WhatsApp
            </label>
          </div>
        )}
      </div>

      <fieldset className="rs-grupo">
        <legend>Tipo de reserva</legend>
        <div className="rs-opcoes">
          {opcoes.types.map((t) => (
            <label key={t.id} className="rs-opcao">
              <input type="radio" name="tipo" checked={campos.tipo === t.id} onChange={() => escolherTipo(t.id)} />
              <span className="rs-cor" style={{ background: t.color }} aria-hidden="true" />
              {t.name}
            </label>
          ))}
        </div>
      </fieldset>

      <div className="rs-quando">
        <div className="rs-bloco">
          <div className="rs-data">
            <TextField label="Data" type="date" value={data} onChange={(e) => { setData(e.target.value); setErro(null); }} />
            <Button variant="secondary" aria-pressed={data === hoje} onClick={() => setData(hoje)}>Hoje</Button>
            <Button variant="secondary" aria-pressed={data === somarDias(hoje, 1)} onClick={() => setData(somarDias(hoje, 1))}>Amanhã</Button>
          </div>
          {diaValido(data) && <p className="rs-sub">{diaPorExtenso(data)}</p>}
          {diaValido(data) && data < hoje && <p className="rs-aviso">Esta data já passou. Confira antes de salvar.</p>}
        </div>
        <fieldset className="rs-grupo">
          <legend>Turno</legend>
          <div className="rs-opcoes rs-opcoes--tres">
            {TURNOS.map((t) => (
              <label key={t} className="rs-opcao">
                <input type="radio" name="turno" checked={turno === t} onChange={() => escolherTurno(t)} />
                {ROTULO_DO_TURNO[t]}
              </label>
            ))}
          </div>
        </fieldset>
      </div>

      <div className="rs-contadores">
        <Contador rotulo="Adultos" valor={campos.adultos} onChange={(n) => mudar("adultos", n)} />
        <Contador rotulo="Crianças pagantes" valor={campos.pagantes} onChange={(n) => mudar("pagantes", n)} />
        <Contador rotulo="Crianças isentas" valor={campos.isentas} onChange={(n) => mudar("isentas", n)} />
      </div>

      <CamposDeCobranca valores={campos} hoje={hoje} formas={opcoes.paymentMethods} onMudar={mudarCobranca} />

      <details className="rs-detalhes">
        <summary>Mais detalhes (opcional)</summary>
        <div className="rs-bloco">
          <div className="rs-linha">
            <TextField label="Horário de chegada" type="time" value={campos.chegada} onChange={(e) => mudar("chegada", e.target.value)} />
            <Select label="Ambiente" value={campos.ambiente} onChange={(e) => mudar("ambiente", e.target.value)}
              options={comOpcaoVazia("A definir", opcoes.areas)} />
            <Select label="Canal do contato" value={campos.canal} onChange={(e) => mudar("canal", e.target.value)}
              options={comOpcaoVazia("Não informado", opcoes.channels.map((c) => ({ id: c, name: ROTULO_DO_CANAL[c] })))} />
          </div>
          <Textarea label="Observação" maxLength={2000} value={campos.observacao} onChange={(e) => mudar("observacao", e.target.value)} />
        </div>
      </details>

      <div className="rs-salvar">
        {erro && <Alert tone="error" role="alert">{erro}</Alert>}
        {erro && conflito && (
          <Link className="ds-button ds-button-secondary ds-button-md rs-link" to={`/reservas/agenda?data=${dataSemResposta.current ?? data}`}>
            Ver a agenda de {diaBr(dataSemResposta.current ?? data)}
          </Link>
        )}
        <div className="rs-salvar-botoes">
          <Link className="ds-button ds-button-secondary ds-button-md rs-link" aria-disabled={salvando || undefined} onClick={aoVoltar}
            to={`/reservas/agenda?data=${diaValido(data) ? data : hoje}`}>Voltar à agenda</Link>
          <Button type="submit" disabled={salvando}>{salvando ? "Salvando…" : "Salvar reserva"}</Button>
        </div>
      </div>
    </form>
  );
}
