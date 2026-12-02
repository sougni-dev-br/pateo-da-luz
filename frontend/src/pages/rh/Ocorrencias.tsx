// Pessoas → Ocorrências: registro de situações dos funcionários (atraso, uniforme…) que descontam
// pontos da gorjeta do ciclo 26→25 em que caem. O ciclo escolhido fica no endereço (?ciclo=2026-12).
// Nada se apaga: corrigir e cancelar deixam autor e motivo. Ciclo com a gorjeta fechada só se consulta.
import { ChevronLeft, ChevronRight, Settings2 } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import {
  type CicloOcorrencias, type DadosCobrancaOcorrencia, type DadosOcorrencia, type Ocorrencia,
  cancelarOcorrencia, corrigirOcorrencia, criarCobrancaOcorrencia, criarOcorrencia, criarTipoOcorrencia, getCicloOcorrencias, salvarTipoOcorrencia,
} from "../../api/client";
import { useSession } from "../../context/SessionContext";
import { Alert, Button, EmptyState, IconButton, StatusBadge, Tabs, useFormatCurrency } from "../../design-system";
import { hasPermission } from "../../lib/permissions";
import { FormCobranca } from "./ocorrencias/FormCobranca";
import { FormOcorrencia } from "./ocorrencias/FormOcorrencia";
import { ListaCobrancas } from "./ocorrencias/ListaCobrancas";
import { ListaOcorrencias } from "./ocorrencias/ListaOcorrencias";
import { TiposOcorrencia } from "./ocorrencias/TiposOcorrencia";
import {
  competenciaDoEndereco, competenciaParaEndereco, dataSugerida, diaBr, filtrarOcorrencias, nomeDaCompetencia, placarDoCiclo, pontosTexto, somarMeses,
} from "./ocorrencias/ocorrenciasTela";
import "./ocorrencias/ocorrencias.css";

const MODULO = "employee-occurrences";
const mensagem = (e: unknown, padrao: string) => (e instanceof Error ? e.message : padrao);
const hojeLocal = () => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(new Date());
const SITUACAO = {
  ABERTO: { tom: "success", texto: "Gorjeta aberta" },
  FECHADO: { tom: "neutral", texto: "Gorjeta fechada" },
  SEM_APURACAO: { tom: "info", texto: "Gorjeta ainda não aberta" },
} as const;

export function Ocorrencias() {
  const { user } = useSession();
  const [params, setParams] = useSearchParams();
  const competencia = useMemo(() => competenciaDoEndereco(params.get("ciclo"), hojeLocal()), [params]);
  const [dados, setDados] = useState<CicloOcorrencias | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [aviso, setAviso] = useState("");
  const [ocupado, setOcupado] = useState(false);
  const [editando, setEditando] = useState<Ocorrencia | null>(null);
  const [pessoa, setPessoa] = useState<string | null>(null);
  const [mostrarCanceladas, setMostrarCanceladas] = useState(false);
  const [verTipos, setVerTipos] = useState(false);
  // Desconta em pontos (do rateio) ou em R$ (cobrança errada, dividida entre pessoas).
  const [modo, setModo] = useState<"pontos" | "reais">("pontos");
  const moeda = useFormatCurrency();
  const tituloForm = useRef<HTMLHeadingElement>(null);

  const pode = {
    criar: hasPermission(user, MODULO, "create"),
    editar: hasPermission(user, MODULO, "edit"),
    cancelar: hasPermission(user, MODULO, "delete"),
    tipos: hasPermission(user, MODULO, "admin"),
    // Em R$ é desconto em dinheiro da gorjeta: pede também a permissão de criar na gorjeta.
    reais: hasPermission(user, "payroll-tips", "create"),
  };

  const carregar = useCallback(async () => {
    setErro(null);
    try {
      setDados(await getCicloOcorrencias(competencia.ano, competencia.mes));
    } catch (e) {
      setErro(mensagem(e, "Não consegui carregar as ocorrências."));
    }
  }, [competencia]);

  useEffect(() => { setEditando(null); setPessoa(null); void carregar(); }, [carregar]);

  // Grava, recarrega o ciclo e anuncia o resultado na região de status. Devolve se deu certo.
  const executar = async (acao: () => Promise<unknown>, avisoFinal: string) => {
    setOcupado(true);
    setErro(null);
    try {
      await acao();
      await carregar();
      setAviso(avisoFinal);
      return true;
    } catch (e) {
      setErro(mensagem(e, "Não consegui gravar."));
      return false;
    } finally {
      setOcupado(false);
    }
  };

  const funcionarios = useMemo(() => new Map((dados?.funcionarios ?? []).map((f) => [f.id, f])), [dados]);
  const nomeDe = (id: string) => funcionarios.get(id)?.nome ?? "Funcionário";
  const irPara = (n: number) => setParams({ ciclo: competenciaParaEndereco(somarMeses(competencia, n)) });

  const salvar = async (d: DadosOcorrencia) => {
    if (editando) {
      const ok = await executar(() => corrigirOcorrencia(editando.id, d), `Ocorrência de ${nomeDe(d.employeeId)} corrigida.`);
      if (ok) setEditando(null);
      return ok;
    }
    return executar(() => criarOcorrencia(d), `Ocorrência de ${nomeDe(d.employeeId)} registrada.`);
  };
  const salvarCobranca = (d: DadosCobrancaOcorrencia) => executar(
    () => criarCobrancaOcorrencia(d),
    `Cobrança de ${moeda(d.valorTotal)} registrada para ${d.divisao.map((p) => nomeDe(p.employeeId)).join(", ")}.`,
  );

  if (!dados) {
    return (
      <section className="panel oc-tela" aria-busy={!erro}>
        <h2>Ocorrências</h2>
        {erro ? <Alert tone="error">{erro}</Alert> : <p className="oc-sub">Carregando…</p>}
      </section>
    );
  }

  const fechado = dados.ciclo.situacao === "FECHADO";
  const situacao = SITUACAO[dados.ciclo.situacao];
  const lista = filtrarOcorrencias(dados.ocorrencias, { pessoa, mostrarCanceladas });
  const canceladas = dados.ocorrencias.filter((o) => o.canceladoEm).length;
  const totalPontos = dados.resumo.reduce((s, r) => s + r.pontos, 0);
  const placar = placarDoCiclo(dados.resumo, dados.cobrancas ?? []);
  const totalReaisCiclo = placar.reduce((s, r) => s + r.reais, 0);
  const semTipos = !dados.tipos.some((t) => t.ativo);
  const cobrancas = (dados.cobrancas ?? []).filter((c) => !pessoa || c.employeeId === pessoa);
  const totalReais = cobrancas.filter((c) => c.status !== "CANCELADA").reduce((s, c) => s + c.valorTotal, 0);
  const emReais = modo === "reais" && !editando && pode.reais;

  return (
    <section className="panel oc-tela" aria-labelledby="oc-titulo">
      <header className="oc-topo">
        {/* O cabeçalho do sistema já mostra o título e a descrição da tela. */}
        <h2 id="oc-titulo" className="oc-sr">Ocorrências</h2>
        <div className="oc-ciclo" role="group" aria-label="Ciclo da gorjeta">
          <div className="oc-ciclo-nav">
            <IconButton label="Ciclo anterior" icon={<ChevronLeft size={16} aria-hidden="true" />} onClick={() => irPara(-1)} />
            <div className="oc-ciclo-texto">
              <strong>Gorjeta de {nomeDaCompetencia(competencia)}</strong>
              <span>{diaBr(dados.ciclo.inicio)} a {diaBr(dados.ciclo.fim)}</span>
            </div>
            <IconButton label="Próximo ciclo" icon={<ChevronRight size={16} aria-hidden="true" />} onClick={() => irPara(1)} />
          </div>
          <StatusBadge tone={situacao.tom}>{situacao.texto}</StatusBadge>
        </div>
      </header>

      <p className="oc-sr" role="status" aria-live="polite">{aviso}</p>
      {erro && <Alert tone="error">{erro}</Alert>}
      {fechado && <Alert tone="info">A gorjeta deste ciclo já foi fechada: as ocorrências só podem ser consultadas. Para mudar, reabra a apuração da gorjeta.</Alert>}

      {!fechado && (editando ? pode.editar : pode.criar) && (
        <div className={`oc-cartao${editando ? " oc-cartao--editando" : ""}`}>
          <h3 ref={tituloForm} tabIndex={-1}>{editando ? `Corrigindo a ocorrência de ${nomeDe(editando.employeeId)}` : "Registrar ocorrência"}</h3>
          {!editando && pode.reais && (
            <Tabs aria-label="Como a ocorrência desconta" value={modo} onChange={(v) => setModo(v as typeof modo)}
              tabs={[{ value: "pontos", label: "Pontos da gorjeta" }, { value: "reais", label: "Valor em R$" }]} />
          )}
          {emReais
            ? <FormCobranca key={dados.ciclo.inicio} ciclo={dados} dataInicial={dataSugerida(dados.ciclo, dados.hoje)} ocupado={ocupado} onSalvar={salvarCobranca} />
            : semTipos && !editando
            ? <p className="oc-sub">Nenhum tipo de ocorrência cadastrado ainda. {pode.tipos ? "Cadastre os tipos e os pontos abaixo." : "Peça a quem administra o módulo para cadastrar os tipos."}</p>
            : <FormOcorrencia ciclo={dados} dataInicial={dataSugerida(dados.ciclo, dados.hoje)} editando={editando} ocupado={ocupado}
                onSalvar={salvar} onCancelarEdicao={() => setEditando(null)} />}
        </div>
      )}

      <div className="oc-corpo">
        <aside className="oc-placar" aria-labelledby="oc-placar-titulo">
          <h3 id="oc-placar-titulo">Descontos no ciclo
            <span>{pontosTexto(totalPontos)}{totalReaisCiclo > 0 ? ` · ${moeda(totalReaisCiclo)}` : ""}</span>
          </h3>
          {placar.length === 0
            ? <p className="oc-sub">Ninguém tem desconto neste ciclo.</p>
            : (
              <ul>
                {placar.map((r) => {
                  const f = funcionarios.get(r.employeeId);
                  const partes = [
                    r.quantidade > 0 ? `${r.quantidade} ${r.quantidade === 1 ? "ocorrência" : "ocorrências"}` : null,
                    r.cobrancas > 0 ? `${r.cobrancas} ${r.cobrancas === 1 ? "cobrança" : "cobranças"}` : null,
                    f && !f.participaGorjeta ? "fora da gorjeta" : null,
                  ].filter(Boolean);
                  return (
                    <li key={r.employeeId}>
                      <button type="button" className="oc-placar-linha" aria-pressed={pessoa === r.employeeId}
                        onClick={() => setPessoa((atual) => (atual === r.employeeId ? null : r.employeeId))}>
                        <span className="oc-placar-nome">{f?.nome ?? "Funcionário"}
                          <small>{partes.join(" · ")}</small>
                        </span>
                        <span className="oc-placar-valores">
                          {r.pontos > 0 && <strong>−{pontosTexto(r.pontos)}</strong>}
                          {r.reais > 0 && <strong>−{moeda(r.reais)}</strong>}
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
        </aside>

        <div className="oc-lista-bloco">
          <div className="oc-lista-topo">
            <h3>{pessoa ? `Ocorrências de ${nomeDe(pessoa)}` : "Todas as ocorrências do ciclo"}</h3>
            <div className="oc-lista-filtros">
              {pessoa && <Button size="sm" variant="secondary" onClick={() => setPessoa(null)}>Ver todos</Button>}
              {canceladas > 0 && (
                <Button size="sm" variant="secondary" aria-pressed={mostrarCanceladas} onClick={() => setMostrarCanceladas((v) => !v)}>
                  {mostrarCanceladas ? "Esconder canceladas" : `Mostrar canceladas (${canceladas})`}
                </Button>
              )}
            </div>
          </div>
          {lista.length === 0
            ? (cobrancas.length === 0
              ? <EmptyState title="Nenhuma ocorrência" description={pessoa ? "Esta pessoa não tem ocorrência neste ciclo." : "Nada registrado neste ciclo."} />
              : <p className="oc-sub">Nenhuma ocorrência em pontos {pessoa ? "desta pessoa " : ""}neste ciclo.</p>)
            : <ListaOcorrencias ocorrencias={lista} funcionarios={funcionarios} ocupado={ocupado}
                podeEditar={pode.editar && !fechado} podeCancelar={pode.cancelar && !fechado}
                onCorrigir={(o) => { setEditando(o); requestAnimationFrame(() => tituloForm.current?.focus()); }}
                onCancelar={(o, motivo) => executar(() => cancelarOcorrencia(o.id, motivo), `Ocorrência de ${nomeDe(o.employeeId)} cancelada.`)} />}
          {cobrancas.length > 0 && (
            <>
              <div className="oc-lista-topo">
                <h3>Cobranças em R$ do ciclo<span className="oc-sub-inline"> · {moeda(totalReais)}</span></h3>
              </div>
              <ListaCobrancas cobrancas={cobrancas} />
              <p className="oc-sub">Corrigir ou cancelar uma cobrança: Apuração de gorjeta → Vales → Cobranças erradas.</p>
            </>
          )}
        </div>
      </div>

      {pode.tipos && (
        <div className="oc-cartao">
          <div className="oc-lista-topo">
            <h3>Tipos de ocorrência e pontos</h3>
            <Button size="sm" variant="secondary" leadingIcon={<Settings2 size={14} aria-hidden="true" />} aria-expanded={verTipos || semTipos}
              onClick={() => setVerTipos((v) => !v)}>{verTipos || semTipos ? "Fechar" : `Gerenciar (${dados.tipos.length})`}</Button>
          </div>
          {(verTipos || semTipos) && (
            <TiposOcorrencia tipos={dados.tipos} ocupado={ocupado}
              onCriar={(d) => executar(() => criarTipoOcorrencia(d), `Tipo "${d.nome}" cadastrado.`)}
              onSalvar={(id, d) => executar(() => salvarTipoOcorrencia(id, d), `Tipo "${d.nome}" salvo.`)} />
          )}
          <p className="oc-sub">Mudar os pontos de um tipo vale para as próximas ocorrências; as já lançadas mantêm os pontos delas.</p>
        </div>
      )}
    </section>
  );
}
