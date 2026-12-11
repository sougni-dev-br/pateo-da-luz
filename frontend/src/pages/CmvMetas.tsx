// CMV → Metas de CMV: meta de CMV % (compras ÷ faturamento) por mês, geral e por divisão da loja
// (Cozinha à la carte, Buffet, Pizzaria/Forneria, Bar, Delivery).
// Mostra o realizado contra a meta, a projeção do fim do mês e quanto ainda dá para comprar sem estourar.
// No modo período (?de=aaaa-mm&ate=aaaa-mm) junta vários meses num número só; as duas visões saem em PDF.
// Só lê compras, pedidos e faturamento que já existem; o cadastro das metas é a única escrita.
import { Plus } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import {
  type AnalisePeriodoMetasCmv, type DivisaoCmv, type HistoricoMetaCmv, type ListaMetasCmv, type PainelMetasCmv, type PeriodoMetasCmv, type VisoesMetaCmv,
  getAnalisePeriodoMetasCmv, getMetasCmv, getPainelMetasCmv, getPeriodoMetasCmv, getVisoesMetasCmv, removerMetaCmv, salvarMetaCmv,
} from "../api/client";
import { abaDoPainel, Alert, Button, idDoPainel, Select, Tabs, TextField } from "../design-system";
import { useSession } from "../context/SessionContext";
import { Esqueleto, pct } from "./cmv-metas/compartilhado";
import { DetalhePedidos } from "./cmv-metas/DetalhePedidos";
import { DivisoesDoMes } from "./cmv-metas/DivisoesDoMes";
import { MargemParaComprar } from "./cmv-metas/MargemParaComprar";
import { ResumoDoMes } from "./cmv-metas/ResumoDoMes";
import { DistribuicaoCompras, ehAbaDistribuicao, type AbaDistribuicao } from "./cmv-metas/DistribuicaoCompras";
import { HistoricoGrafico } from "./cmv-metas/HistoricoGrafico";
import { MetasCadastradas } from "./cmv-metas/MetasCadastradas";
import { descreverPeriodo, type FaixaDeMeta, type MetasDoEscopo } from "./cmv-metas/vigencias";
import { RegrasDivisao } from "./cmv-metas/RegrasDivisao";
import { RitmoDaMeta } from "./cmv-metas/RitmoDaMeta";
import { DIVISOES } from "./cmv-metas/divisoes";
import { FiltroDoPeriodo } from "./cmv-metas/FiltroDoPeriodo";
import { BotaoImprimirMetas } from "./cmv-metas/impressao/BotaoImprimirMetas";
import type { ConteudoDaFolha } from "./cmv-metas/impressao/FolhaDasMetas";
import { nomeDoPeriodo, periodoDaUrl, problemaDoPeriodo, somarMeses, type Periodo } from "./cmv-metas/periodo";
import { nomeDoMes, TabelaDoHistorico } from "./cmv-metas/TabelaDoHistorico";
import { VisaoDoPeriodo } from "./cmv-metas/VisaoDoPeriodo";
import { AnaliseDoPeriodo } from "./cmv-metas/AnaliseDoPeriodo";
import { PeriodBar } from "./dashboard/PeriodBar";
import { competenceOf, isValidCompetence, monthInfo, shiftCompetence } from "./dashboard/logic";
import "./CmvMetas.css";

const mensagem = (e: unknown, padrao: string) => (e instanceof Error ? e.message : padrao);
const decimal = (texto: string) => Number(texto.replace(",", "."));

/** Esqueleto da tela enquanto o painel do mês chega: mesmo formato dos blocos, sem a página pular. */
function EsqueletoDoPainel() {
  return (
    <div className="mt-esqueleto-painel" aria-hidden>
      <div className="mt-resumo">
        <Esqueleto altura={196} />
        <div className="mt-numeros">
          {[0, 1, 2, 3].map((i) => <Esqueleto key={i} altura={70} />)}
        </div>
      </div>
      <Esqueleto altura={88} />
      <div className="mt-divs">
        {[0, 1, 2, 3, 4].map((i) => <Esqueleto key={i} altura={180} />)}
      </div>
    </div>
  );
}

const ID_HISTORICO = "mt-historico";
const ID_CONFIG = "mt-config";
type AbaConfig = "metas" | "rateio";

type FormMeta = { escopo: "GERAL" | "DIVISAO"; divisao: DivisaoCmv | ""; alvo: string; alerta: string; inicio: string; observacao: string; alterando?: boolean };
const FORM_VAZIO = (inicio: string): FormMeta => ({ escopo: "GERAL", divisao: "", alvo: "", alerta: "", inicio, observacao: "" });
const paraCampo = (v: number) => String(v).replace(".", ",");

export function CmvMetas() {
  // Mesmo seletor e mesmo ?mes=aaaa-mm do Dashboard: o mês escolhido fica no endereço.
  const [params, setParams] = useSearchParams();
  const hoje = new Date();
  const mesDaUrl = params.get("mes");
  const mes = isValidCompetence(mesDaUrl) ? mesDaUrl : competenceOf(hoje);
  // Mês, aba da distribuição e forma do histórico ficam no endereço: o link aberto mostra a mesma visão.
  const setParam = (chave: string, valor: string) => setParams((p) => { const n = new URLSearchParams(p); n.set(chave, valor); return n; }, { replace: true });
  const setMes = (novo: string) => setParam("mes", novo);
  const abaDaUrl = params.get("visao");
  const aba: AbaDistribuicao = ehAbaDistribuicao(abaDaUrl) ? abaDaUrl : "categoria";
  const historicoEmTabela = params.get("historico") === "tabela";
  // Modo período: os dois meses no endereço. Período inválido (invertido, no futuro, longo demais) não consulta;
  // o filtro mostra o motivo.
  const periodo = periodoDaUrl(params);
  const mesDeHoje = competenceOf(hoje);
  const deP = periodo?.de ?? null;
  const ateP = periodo?.ate ?? null;
  const periodoValido = periodo != null && problemaDoPeriodo(periodo, mesDeHoje) == null;
  const [dadosPeriodo, setDadosPeriodo] = useState<PeriodoMetasCmv | null>(null);
  const [analise, setAnalise] = useState<AnalisePeriodoMetasCmv | null>(null);
  const [erroAnalise, setErroAnalise] = useState<string | null>(null);
  const setPeriodo = (p: Periodo) => setParams((atual) => { const n = new URLSearchParams(atual); n.set("de", p.de); n.set("ate", p.ate); return n; }, { replace: true });
  // Ao entrar no período: os 3 meses que terminam no mês que estava na tela (nunca depois de hoje).
  const irParaPeriodo = () => {
    if (periodo) return; // já no período: clicar de novo não troca o que foi escolhido
    const fim = mes > mesDeHoje ? mesDeHoje : mes;
    setPeriodo({ de: somarMeses(fim, -2), ate: fim });
  };
  // Ao voltar para um mês: o último mês do período.
  const irParaMes = () => periodo && setParams((atual) => {
    const n = new URLSearchParams(atual);
    if (ateP) n.set("mes", ateP);
    n.delete("de");
    n.delete("ate");
    return n;
  }, { replace: true });
  const [visoes, setVisoes] = useState<VisoesMetaCmv | null>(null);
  const [erroVisoes, setErroVisoes] = useState<string | null>(null);
  const [atualizadoEm, setAtualizadoEm] = useState<Date | null>(null);
  const [painel, setPainel] = useState<PainelMetasCmv | null>(null);
  const [cadastro, setCadastro] = useState<ListaMetasCmv | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [aviso, setAviso] = useState("");
  const [carregando, setCarregando] = useState(true);
  const [form, setForm] = useState<FormMeta | null>(null);
  const [salvando, setSalvando] = useState(false);
  // Erro do salvamento fica dentro do formulário (perto do botão), não no topo da tela; o foco vai até ele.
  const [erroForm, setErroForm] = useState<string | null>(null);
  const erroFormRef = useRef<HTMLDivElement>(null);
  useEffect(() => { if (erroForm) erroFormRef.current?.focus(); }, [erroForm]);
  const formRef = useRef<HTMLHeadingElement>(null);
  const abrirForm = (f: FormMeta | null) => {
    setErroForm(null);
    setForm(f);
    if (f) requestAnimationFrame(() => {
      formRef.current?.scrollIntoView?.({ block: "start", behavior: "smooth" });
      formRef.current?.focus({ preventScroll: true });
    });
  };

  // Cada carga tem um número; resposta de carga antiga (mês trocado no meio) é descartada.
  const cargaAtual = useRef(0);
  const { hasPermission, user } = useSession();
  const [verPedidos, setVerPedidos] = useState(false);
  const carregar = useCallback(async () => {
    const carga = ++cargaAtual.current;
    const vale = () => carga === cargaAtual.current;
    setErro(null);
    setCarregando(true);
    if (deP && ateP) {
      // Números de outro período nunca ficam na tela enquanto este carrega.
      setDadosPeriodo((d) => (d?.de === deP && d?.ate === ateP ? d : null));
      setAnalise((x) => (x?.de === deP && x?.ate === ateP ? x : null));
      setErroAnalise(null);
      // A análise (divisões, comparativos, altas) é mais pesada: corre à parte, sem segurar o resumo do período.
      if (periodoValido) {
        getAnalisePeriodoMetasCmv(deP, ateP)
          .then((x) => { if (vale()) setAnalise(x); })
          .catch((e) => { if (vale()) { setAnalise(null); setErroAnalise(mensagem(e, "Não foi possível carregar a análise do período.")); } });
      }
      try {
        const [p, c] = await Promise.all([periodoValido ? getPeriodoMetasCmv(deP, ateP) : Promise.resolve(null), getMetasCmv()]);
        if (!vale()) return;
        setDadosPeriodo(p);
        setCadastro(c);
        setAtualizadoEm(new Date());
      } catch (e) {
        if (vale()) setErro(mensagem(e, "Não foi possível carregar o período."));
      } finally {
        if (vale()) setCarregando(false);
      }
      return;
    }
    setErroVisoes(null);
    // Números de outro mês nunca ficam na tela enquanto este carrega (nem se ele falhar).
    setPainel((p) => (p?.mes === mes ? p : null));
    setVisoes((v) => (v?.mes === mes ? v : null));
    // As visões são extras e mais pesadas: correm à parte, sem segurar o painel; se falharem, o erro fica no lugar delas.
    getVisoesMetasCmv(mes)
      .then((v) => { if (vale()) setVisoes(v); })
      .catch((e) => { if (vale()) { setVisoes(null); setErroVisoes(mensagem(e, "Não foi possível carregar o ritmo e a distribuição.")); } });
    try {
      const [p, c] = await Promise.all([getPainelMetasCmv(mes), getMetasCmv()]);
      if (!vale()) return;
      setPainel(p);
      setCadastro(c);
      setAtualizadoEm(new Date());
    } catch (e) {
      if (vale()) setErro(mensagem(e, "Não foi possível carregar as metas."));
    } finally {
      if (vale()) setCarregando(false);
    }
  }, [mes, deP, ateP, periodoValido]);

  useEffect(() => { void carregar(); }, [carregar]);

  const geral = painel?.linhas.find((l) => l.escopo === "GERAL") ?? null;
  const opcoesDivisao = useMemo(() => DIVISOES.map((d) => ({ value: d.id, label: d.nome })), []);
  // Configuração (metas e rateio) fica no fim, numa seção com duas abas; a aba aberta vai no endereço.
  const abaConfig: AbaConfig = params.get("config") === "rateio" ? "rateio" : "metas";
  // O rateio só carrega quando a aba dele é aberta pela primeira vez; depois fica montado (escondido na outra
  // aba), para uma regra em edição não se perder ao conferir as metas.
  const [rateioAberto, setRateioAberto] = useState(abaConfig === "rateio");
  useEffect(() => { if (abaConfig === "rateio") setRateioAberto(true); }, [abaConfig]);
  const tituloConfigRef = useRef<HTMLHeadingElement>(null);
  // "Ver as regras de rateio" (nas divisões) abre a aba do rateio e leva a tela e o foco até ela.
  const abrirRegras = () => {
    setParam("config", "rateio");
    requestAnimationFrame(() => {
      tituloConfigRef.current?.scrollIntoView?.({ block: "start", behavior: "smooth" });
      tituloConfigRef.current?.focus({ preventScroll: true });
    });
  };

  async function salvar() {
    if (!form) return;
    setSalvando(true);
    setErro(null);
    setErroForm(null);
    try {
      await salvarMetaCmv({
        escopo: form.escopo,
        divisao: form.escopo === "DIVISAO" ? form.divisao || null : null,
        alvoPercentual: decimal(form.alvo),
        alertaPercentual: decimal(form.alerta),
        inicio: form.inicio,
        observacao: form.observacao.trim() || null,
      });
      abrirForm(null);
      await carregar();
      setAviso("Meta salva.");
    } catch (e) {
      setErroForm(mensagem(e, "Não foi possível salvar a meta."));
    } finally {
      setSalvando(false);
    }
  }

  // Alterar a meta que vale hoje é cadastrar a nova a partir deste mês (a antiga termina na véspera);
  // na agendada, é trocar a própria agendada.
  function alterarMeta(grupo: MetasDoEscopo, faixa: FaixaDeMeta) {
    abrirForm({
      escopo: grupo.escopo === "DIVISAO" ? "DIVISAO" : "GERAL",
      divisao: grupo.escopo === "DIVISAO" ? grupo.divisao ?? "" : "",
      alvo: paraCampo(faixa.alvoPercentual),
      alerta: paraCampo(faixa.alertaPercentual),
      inicio: faixa.situacao === "AGENDADA" ? faixa.inicio : mesDeHoje,
      observacao: faixa.observacao ?? "",
      alterando: true,
    });
  }

  async function remover(grupo: MetasDoEscopo, faixa: FaixaDeMeta) {
    const qual = `${grupo.escopo === "GERAL" ? "a meta geral" : `a meta de ${grupo.nome}`} (${pct(faixa.alvoPercentual)}, ${descreverPeriodo(faixa)})`;
    const varios = faixa.ids.length > 1 ? ` São ${faixa.ids.length} meses cadastrados, e todos saem.` : "";
    if (!window.confirm(`Remover ${qual}?${varios} Os meses dela passam a aparecer como "sem meta".`)) return;
    setErro(null);
    let removidos = 0;
    let falha: string | null = null;
    try {
      for (const id of faixa.ids) { await removerMetaCmv(id); removidos++; }
    } catch (e) {
      falha = mensagem(e, "Não foi possível remover a meta.");
    }
    // Mesmo se parar no meio, a lista volta a mostrar o que ficou de fato. O erro entra depois da recarga
    // (que limpa os avisos), para não sumir da tela.
    await carregar();
    if (falha) setErro(removidos > 0 ? `${falha} ${removidos} de ${faixa.ids.length} meses chegaram a sair; a lista mostra o que ficou.` : falha);
    else setAviso(faixa.ids.length > 1 ? `${faixa.ids.length} meses de meta removidos.` : "Meta removida.");
  }

  // Um bloco de histórico só: gráfico ou tabela (a escolha fica no endereço e vale para o mês e para o período).
  const blocoDoHistorico = (titulo: string, historico: HistoricoMetaCmv[], rotuloTabela: string) => (
    <div className="mt-bloco">
      <div className="mt-bloco-cabeca">
        <h3>{titulo}</h3>
        <Tabs
          className="mt-alternar"
          tabs={[{ value: "grafico", label: "Gráfico" }, { value: "tabela", label: "Tabela" }]}
          value={historicoEmTabela ? "tabela" : "grafico"}
          onChange={(v) => setParam("historico", v)}
          aria-label="Mostrar o histórico como"
          idBase={ID_HISTORICO}
        />
      </div>
      <div role="tabpanel" tabIndex={0} id={idDoPainel(ID_HISTORICO)} aria-labelledby={abaDoPainel(ID_HISTORICO, historicoEmTabela ? "tabela" : "grafico")}>
        {historicoEmTabela ? <TabelaDoHistorico historico={historico} rotulo={rotuloTabela} /> : <HistoricoGrafico historico={historico} />}
      </div>
    </div>
  );

  // O PDF sai do que está na tela: o mês (com as visões, se já chegaram) ou o período.
  const conteudoDoPdf: ConteudoDaFolha | null = periodo
    ? (dadosPeriodo && dadosPeriodo.de === periodo.de && dadosPeriodo.ate === periodo.ate ? { tipo: "periodo", periodo: dadosPeriodo, analise: analise?.de === periodo.de && analise.ate === periodo.ate ? analise : null } : null)
    : (painel && geral && painel.mes === mes ? { tipo: "mes", painel, visoes: visoes?.mes === mes ? visoes : null } : null);
  const acoes = (
    <>
      <BotaoImprimirMetas conteudo={conteudoDoPdf} titulo={periodo ? nomeDoPeriodo(periodo) : nomeDoMes(mes)} usuario={user?.name ?? ""} />
      <Button onClick={() => abrirForm(FORM_VAZIO(periodo ? mesDeHoje : mes))}><Plus size={16} aria-hidden /> Nova meta</Button>
    </>
  );

  return (
    <section className="mt-tela">
      {/* Sempre montado e fora da área ocupada: o leitor de tela anuncia quando o texto muda. */}
      <p className="mt-sr" role="status">{carregando && !(periodo ? dadosPeriodo : painel) ? (periodo ? "Carregando o período…" : "Carregando as metas do mês…") : ""}</p>
      <div className="mt-modo" role="group" aria-label="Ver as metas de">
        <button type="button" aria-pressed={!periodo} onClick={irParaMes}>Um mês</button>
        <button type="button" aria-pressed={Boolean(periodo)} onClick={irParaPeriodo}>Período</button>
      </div>
      {periodo ? (
        <FiltroDoPeriodo
          periodo={periodo}
          mesAtual={mesDeHoje}
          carregando={carregando}
          atualizadoEm={atualizadoEm}
          onChange={setPeriodo}
          onRefresh={() => void carregar()}
          actions={acoes}
        />
      ) : (
        <PeriodBar
          eyebrow="Metas de CMV · meta × realizado"
          competence={mes}
          info={monthInfo(mes, hoje)}
          loading={carregando}
          updatedAt={atualizadoEm}
          onChange={setMes}
          onStep={(delta) => setMes(shiftCompetence(mes, delta))}
          onToday={() => setMes(competenceOf(new Date()))}
          onRefresh={() => void carregar()}
          actions={acoes}
        />
      )}

      {erro && <Alert tone="error">{erro}</Alert>}
      {aviso && <Alert tone="success" onClick={() => setAviso("")}>{aviso}</Alert>}

      {form && (
        <div className="mt-cartao" role="group" aria-label={form.alterando ? "Alterar meta de CMV" : "Nova meta de CMV"}>
          <h3 ref={formRef} tabIndex={-1}>{form.alterando ? "Alterar meta" : "Nova meta"}</h3>
          <p className="mt-ajuda">
            {form.alterando
              ? "O valor novo vale a partir do mês escolhido. Os meses antes dele ficam com a meta que tinham."
              : "A meta vale a partir do mês escolhido. A que estava valendo termina na véspera, e o histórico dela se mantém."}
          </p>
          <div className="mt-form">
            <Select label="Vale para" value={form.escopo} disabled={form.alterando} onChange={(e) => setForm({ ...form, escopo: e.target.value as "GERAL" | "DIVISAO", divisao: "" })}
              options={[{ value: "GERAL", label: "Restaurante todo" }, { value: "DIVISAO", label: "Uma divisão da loja" }]} />
            {form.escopo === "DIVISAO" && (
              <Select label="Divisão" value={form.divisao} disabled={form.alterando} onChange={(e) => setForm({ ...form, divisao: e.target.value as DivisaoCmv | "" })}
                options={[{ value: "", label: "Escolha…" }, ...opcoesDivisao]} />
            )}
            <TextField label="A partir de" type="month" value={form.inicio} onChange={(e) => setForm({ ...form, inicio: e.target.value })} />
            <TextField label="Meta (%)" inputMode="decimal" placeholder="30" value={form.alvo} onChange={(e) => setForm({ ...form, alvo: e.target.value })} hint="Acima disso fica vermelho." />
            <TextField label="Alerta (%)" inputMode="decimal" placeholder="27" value={form.alerta} onChange={(e) => setForm({ ...form, alerta: e.target.value })} hint="Daqui até a meta fica amarelo." />
            <TextField label="Observação" value={form.observacao} maxLength={300} onChange={(e) => setForm({ ...form, observacao: e.target.value })} />
          </div>
          {erroForm && (
            <div ref={erroFormRef} tabIndex={-1} role="alert" className="mt-erro-form">
              <Alert tone="error">{erroForm}</Alert>
            </div>
          )}
          <div className="mt-acoes">
            <Button onClick={() => void salvar()} disabled={salvando}>{salvando ? "Salvando…" : "Salvar meta"}</Button>
            <Button variant="secondary" onClick={() => abrirForm(null)} disabled={salvando}>Cancelar</Button>
          </div>
        </div>
      )}

      {periodo && !dadosPeriodo && carregando && <EsqueletoDoPainel />}
      {periodo && dadosPeriodo && (
        <>
          <VisaoDoPeriodo periodo={dadosPeriodo} />
          {blocoDoHistorico("Mês a mês (geral)", dadosPeriodo.meses, "CMV contra a meta, mês a mês do período")}
          <AnaliseDoPeriodo analise={analise?.de === dadosPeriodo.de && analise.ate === dadosPeriodo.ate ? analise : null} periodo={dadosPeriodo} erro={erroAnalise} />
        </>
      )}

      {!periodo && !painel && carregando && <EsqueletoDoPainel />}

      {!periodo && painel && geral && (
        <>
          <ResumoDoMes painel={painel} geral={geral} verPedidos={verPedidos} onAlternarPedidos={() => setVerPedidos((v) => !v)} />

          {verPedidos && painel.pedidos && (
            <div id="mt-detalhe-pedidos" className="mt-cartao" role="region" aria-label="Pedidos de compra na conta">
              <h3>Pedidos em andamento: de onde vem o número</h3>
              <DetalhePedidos detalhe={painel.pedidos} podeAbrirPedidos={hasPermission("purchase-orders", "view")} />
            </div>
          )}

          {geral.projecao && geral.meta && <MargemParaComprar projecao={geral.projecao} alvoPercentual={geral.meta.alvoPercentual} />}

          <DivisoesDoMes
            painel={painel}
            onDefinirMeta={(divisao) => abrirForm({ ...FORM_VAZIO(mes), escopo: "DIVISAO", divisao })}
            onVerRegras={abrirRegras}
          />

          <div className="mt-bloco">
            <h3>Ritmo do mês</h3>
            {erroVisoes ? <Alert tone="error">{erroVisoes}</Alert> : visoes ? <RitmoDaMeta key={visoes.mes} visoes={visoes} realizadoPeloCmvReal={geral.base === "CMV_REAL"} /> : <Esqueleto altura={250} />}
          </div>

          <DistribuicaoCompras visoes={erroVisoes ? null : visoes} erro={erroVisoes} aba={aba} onAba={(v) => setParam("visao", v)} />

          {blocoDoHistorico("Últimos 6 meses (geral)", painel.historico, "Histórico de CMV contra a meta")}
        </>
      )}

      <section className="mt-bloco mt-config" id="mt-regras" aria-labelledby="mt-config-titulo">
        <div className="mt-bloco-cabeca">
          <h3 id="mt-config-titulo" ref={tituloConfigRef} tabIndex={-1}>Configurar</h3>
          <Tabs
            className="mt-alternar"
            tabs={[{ value: "metas", label: "Metas" }, { value: "rateio", label: "Rateio entre as divisões" }]}
            value={abaConfig}
            onChange={(v) => setParam("config", v)}
            aria-label="O que configurar"
            idBase={ID_CONFIG}
          />
        </div>
        {/* Sem tabIndex no painel: ele já tem botões, que são a próxima parada do Tab. */}
        <div role="tabpanel" id={idDoPainel(ID_CONFIG)} aria-labelledby={abaDoPainel(ID_CONFIG, abaConfig)}>
          {rateioAberto && <div hidden={abaConfig !== "rateio"}><RegrasDivisao mes={mes} onMudou={() => void carregar()} /></div>}
          {abaConfig === "metas" && (
            <MetasCadastradas
              cadastro={cadastro}
              carregando={carregando}
              mesAtual={mesDeHoje}
              podeAlterar={hasPermission("cmv-metas", "create") && hasPermission("cmv-metas", "edit")}
              podeRemover={hasPermission("cmv-metas", "delete")}
              onAlterar={alterarMeta}
              onRemover={(g, f) => void remover(g, f)}
            />
          )}
        </div>
      </section>
    </section>
  );
}
