// CMV → Metas de CMV: meta de CMV % (compras ÷ faturamento) por mês, geral e por divisão da loja
// (Cozinha à la carte, Buffet, Pizzaria/Forneria, Bar, Delivery).
// Mostra o realizado contra a meta, a projeção do fim do mês e quanto ainda dá para comprar sem estourar.
// Só lê compras, pedidos e faturamento que já existem; o cadastro das metas é a única escrita.
import { Plus, Trash2 } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import {
  type DivisaoCmv, type LinhaPainelMetaCmv, type ListaMetasCmv, type PainelMetasCmv, type StatusMetaCmv, type VisoesMetaCmv,
  getMetasCmv, getPainelMetasCmv, getVisoesMetasCmv, removerMetaCmv, salvarMetaCmv,
} from "../api/client";
import { abaDoPainel, Alert, Button, EmptyState, idDoPainel, Money, Select, StatusBadge, Table, Tabs, TextField } from "../design-system";
import type { StatusTone } from "../design-system";
import { useSession } from "../context/SessionContext";
import { DetalhePedidos } from "./cmv-metas/DetalhePedidos";
import { DistribuicaoCompras, ehAbaDistribuicao, type AbaDistribuicao } from "./cmv-metas/DistribuicaoCompras";
import { HistoricoGrafico } from "./cmv-metas/HistoricoGrafico";
import { RegrasDivisao } from "./cmv-metas/RegrasDivisao";
import { RitmoDaMeta } from "./cmv-metas/RitmoDaMeta";
import { DIVISOES } from "./cmv-metas/divisoes";
import { PeriodBar } from "./dashboard/PeriodBar";
import { competenceOf, isValidCompetence, monthInfo, shiftCompetence } from "./dashboard/logic";
import "./CmvMetas.css";

const mensagem = (e: unknown, padrao: string) => (e instanceof Error ? e.message : padrao);
const pct = (v: number | null | undefined) => (v == null ? "—" : `${v.toLocaleString("pt-BR", { minimumFractionDigits: 1, maximumFractionDigits: 2 })}%`);
const nomeDoMes = (mes: string) => {
  const [a, m] = mes.split("-").map(Number);
  return new Date(Date.UTC(a, m - 1, 1)).toLocaleDateString("pt-BR", { month: "long", year: "numeric", timeZone: "UTC" });
};
const decimal = (texto: string) => Number(texto.replace(",", "."));

const ROTULO: Record<Exclude<StatusMetaCmv, "SEM_DADOS">, string> = { VERDE: "Dentro da meta", AMARELO: "Em alerta", VERMELHO: "Acima da meta" };
const TOM: Record<StatusMetaCmv, StatusTone> = { VERDE: "success", AMARELO: "warning", VERMELHO: "danger", SEM_DADOS: "neutral" };

// SEM_DADOS tem duas causas, e o texto diz qual: sem meta cadastrada, ou meta sem faturamento para comparar.
function Selo({ status, temMeta }: { status: StatusMetaCmv; temMeta: boolean }) {
  const texto = status === "SEM_DADOS" ? (temMeta ? "Sem faturamento no mês" : "Sem meta") : ROTULO[status];
  return <StatusBadge tone={TOM[status]}>{texto}</StatusBadge>;
}

const ROTULO_BASE = { CMV_REAL: "CMV real", COMPRAS: "compras" } as const;
const DICA_BASE = { CMV_REAL: "CMV real do ciclo contado", COMPRAS: "Compras ÷ faturamento do mês" } as const;

function Barra({ linha }: { linha: LinhaPainelMetaCmv }) {
  if (!linha.meta || linha.realizadoPercentual == null) return null;
  const { alvoPercentual, alertaPercentual } = linha.meta;
  // A escala vai até 120% da meta, para o estouro continuar visível.
  const escala = alvoPercentual * 1.2;
  const largura = Math.min(100, (linha.realizadoPercentual / escala) * 100);
  return (
    <div className="mt-barra" role="img" aria-label={`Realizado ${pct(linha.realizadoPercentual)} para meta de ${pct(alvoPercentual)}`}>
      <div className={`mt-barra-cheia mt-${linha.status.toLowerCase()}`} style={{ width: `${largura}%` }} />
      <span className="mt-barra-marca" style={{ left: `${(alertaPercentual / escala) * 100}%` }} title={`Alerta ${pct(alertaPercentual)}`} />
      <span className="mt-barra-marca mt-barra-meta" style={{ left: `${(alvoPercentual / escala) * 100}%` }} title={`Meta ${pct(alvoPercentual)}`} />
    </div>
  );
}

function Margem({ linha }: { linha: LinhaPainelMetaCmv }) {
  const p = linha.projecao;
  if (!p || p.margemParaComprar == null) return <span className="mt-sub">—</span>;
  const estourou = p.margemParaComprar < 0;
  return (
    <span className={estourou ? "mt-estouro" : undefined}>
      {estourou ? "Estourou em " : "Ainda dá para comprar "}
      <Money value={Math.abs(p.margemParaComprar)} />
    </span>
  );
}

const ID_HISTORICO = "mt-historico";

type FormMeta = { escopo: "GERAL" | "DIVISAO"; divisao: DivisaoCmv | ""; alvo: string; alerta: string; inicio: string; observacao: string };
const FORM_VAZIO = (inicio: string): FormMeta => ({ escopo: "GERAL", divisao: "", alvo: "", alerta: "", inicio, observacao: "" });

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
  const aba: AbaDistribuicao = ehAbaDistribuicao(abaDaUrl) ? abaDaUrl : "divisao";
  const historicoEmTabela = params.get("historico") === "tabela";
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
  const abrirForm = (f: FormMeta | null) => { setErroForm(null); setForm(f); };

  // Cada carga tem um número; resposta de carga antiga (mês trocado no meio) é descartada.
  const cargaAtual = useRef(0);
  const { hasPermission } = useSession();
  const [verPedidos, setVerPedidos] = useState(false);
  const carregar = useCallback(async () => {
    const carga = ++cargaAtual.current;
    const vale = () => carga === cargaAtual.current;
    setErro(null);
    setCarregando(true);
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
  }, [mes]);

  useEffect(() => { void carregar(); }, [carregar]);

  const geral = painel?.linhas.find((l) => l.escopo === "GERAL") ?? null;
  const opcoesDivisao = useMemo(() => DIVISOES.map((d) => ({ value: d.id, label: d.nome })), []);
  const [verRegras, setVerRegras] = useState(false);
  const tituloRegrasRef = useRef<HTMLHeadingElement>(null);
  // O bloco das regras fica no fim da tela: abrir pelo aviso leva a tela e o foco até ele.
  const abrirRegras = () => {
    setVerRegras(true);
    requestAnimationFrame(() => {
      tituloRegrasRef.current?.scrollIntoView?.({ block: "start", behavior: "smooth" });
      tituloRegrasRef.current?.focus({ preventScroll: true });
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

  async function remover(id: string) {
    if (!window.confirm("Remover esta vigência de meta? O histórico dos meses dela passa a aparecer como \"sem meta\".")) return;
    setErro(null);
    try {
      await removerMetaCmv(id);
      await carregar();
      setAviso("Vigência removida.");
    } catch (e) {
      setErro(mensagem(e, "Não foi possível remover a meta."));
    }
  }

  return (
    <section className="mt-tela">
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
        actions={<Button onClick={() => abrirForm(FORM_VAZIO(mes))}><Plus size={16} aria-hidden /> Nova meta</Button>}
      />
      <p className="mt-ajuda">Com o ciclo do mês já contado, a meta é conferida contra o CMV real. Antes disso (e nas divisões), contra compras ÷ faturamento, só para acompanhar o caminho.</p>

      {erro && <Alert tone="error">{erro}</Alert>}
      {aviso && <Alert tone="success" onClick={() => setAviso("")}>{aviso}</Alert>}

      {form && (
        <div className="mt-cartao" role="group" aria-label="Nova meta de CMV">
          <h3>Nova meta</h3>
          <p className="mt-ajuda">A meta vale a partir do mês escolhido. A que estava valendo termina na véspera, e o histórico dela se mantém.</p>
          <div className="mt-form">
            <Select label="Vale para" value={form.escopo} onChange={(e) => setForm({ ...form, escopo: e.target.value as "GERAL" | "DIVISAO", divisao: "" })}
              options={[{ value: "GERAL", label: "Restaurante todo" }, { value: "DIVISAO", label: "Uma divisão da loja" }]} />
            {form.escopo === "DIVISAO" && (
              <Select label="Divisão" value={form.divisao} onChange={(e) => setForm({ ...form, divisao: e.target.value as DivisaoCmv | "" })}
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

      {!painel && carregando && <p className="mt-ajuda">Carregando…</p>}

      {painel && geral && (
        <>
          <div className="mt-resumo">
            <div className={`mt-destaque mt-${geral.status.toLowerCase()}`}>
              <span className="mt-sub">{geral.base === "CMV_REAL" ? "CMV real do ciclo" : "Compras ÷ faturamento (ciclo ainda sem contagem)"} · {nomeDoMes(painel.mes)}{painel.mesCorrente ? ` · até ${painel.ateODia.split("-").reverse().join("/")}` : ""}</span>
              <strong>{pct(geral.realizadoPercentual)}</strong>
              <span>{geral.meta ? `Meta ${pct(geral.meta.alvoPercentual)} · alerta ${pct(geral.meta.alertaPercentual)}` : "Sem meta para este mês"}</span>
              <Selo status={geral.status} temMeta={Boolean(geral.meta)} />
              <Barra linha={geral} />
            </div>
            <dl className="mt-numeros">
              <div><dt>Faturamento líquido</dt><dd><Money value={painel.faturamento} /></dd></div>
              <div><dt>Compras no mês</dt><dd><Money value={geral.compras} /></dd></div>
              <div>
                <dt>Pedidos em andamento</dt>
                <dd><Money value={geral.pedidosAbertos} /></dd>
                {painel.pedidos && (
                  <button type="button" className="mt-link" aria-expanded={verPedidos} aria-controls="mt-detalhe-pedidos" onClick={() => setVerPedidos((v) => !v)}>
                    {verPedidos ? "Esconder pedidos" : `Ver pedidos (${painel.pedidos.contados.length} na conta)`}
                  </button>
                )}
              </div>
              <div><dt>CMV real do ciclo</dt><dd>{painel.cmvRealCiclo ? `${pct(painel.cmvRealCiclo.percentual)} (${painel.cmvRealCiclo.status === "CLOSED" ? "fechado" : "em aberto"})` : "—"}</dd></div>
              <div><dt>Compras ÷ faturamento</dt><dd>{pct(geral.comprasSobreFaturamento)}</dd></div>
            </dl>
          </div>

          {verPedidos && painel.pedidos && (
            <div id="mt-detalhe-pedidos" className="mt-cartao" role="region" aria-label="Pedidos de compra na conta">
              <h3>Pedidos em andamento: de onde vem o número</h3>
              <DetalhePedidos detalhe={painel.pedidos} podeAbrirPedidos={hasPermission("purchase-orders", "view")} />
            </div>
          )}

          {geral.projecao && geral.projecao.margemParaComprar != null && (
            <Alert tone={geral.projecao.margemParaComprar < 0 ? "error" : "info"}>
              No ritmo atual o mês fecha com <Money value={geral.projecao.faturamentoProjetado} /> de faturamento. O teto de compras na meta é <Money value={geral.projecao.tetoDeCompras} />;
              {geral.projecao.margemParaComprar < 0
                ? <> já estourou em <Money value={Math.abs(geral.projecao.margemParaComprar)} /> contando os pedidos em andamento.</>
                : <> ainda dá para comprar <Money value={geral.projecao.margemParaComprar} /> contando os pedidos em andamento.</>}
              {" "}<span className="mt-sub">O ritmo usa o faturamento até ontem, porque o de hoje só entra à noite. O delivery costuma chegar com alguns dias de atraso, então a projeção tende a sair um pouco acima.</span>
            </Alert>
          )}

          <div className="mt-bloco">
            <h3>Ritmo do mês</h3>
            {erroVisoes ? <Alert tone="error">{erroVisoes}</Alert> : visoes ? <RitmoDaMeta key={visoes.mes} visoes={visoes} realizadoPeloCmvReal={geral.base === "CMV_REAL"} /> : <p className="mt-ajuda">Carregando…</p>}
          </div>

          <DistribuicaoCompras
            visoes={erroVisoes ? null : visoes}
            aba={aba}
            onAba={(v) => setParam("visao", v)}
            divisoes={<>
            <Table className="mt-tabela" aria-label="Realizado contra a meta">
              <Table.Head>
                <Table.Row>
                  <Table.Th>Escopo</Table.Th>
                  <Table.Th align="right">Meta</Table.Th>
                  <Table.Th align="right">Realizado</Table.Th>
                  <Table.Th align="right">Faturamento</Table.Th>
                  <Table.Th align="right">Compras</Table.Th>
                  <Table.Th>Situação</Table.Th>
                  <Table.Th>Margem para comprar</Table.Th>
                </Table.Row>
              </Table.Head>
              <Table.Body>
                {painel.linhas.map((l) => (
                  <Table.Row key={l.divisao ?? "geral"}>
                    <Table.Td className="mt-titulo">{l.nome}</Table.Td>
                    <Table.Td align="right" data-label="Meta">{l.meta ? pct(l.meta.alvoPercentual) : "—"}</Table.Td>
                    <Table.Td align="right" data-label="Realizado"><span className="mt-celula">{pct(l.realizadoPercentual)}<span className="mt-sub" title={DICA_BASE[l.base]}>{ROTULO_BASE[l.base]}</span></span></Table.Td>
                    <Table.Td align="right" data-label="Faturamento"><Money value={l.faturamento} /></Table.Td>
                    <Table.Td align="right" data-label="Compras"><Money value={l.compras} /></Table.Td>
                    <Table.Td data-label="Situação"><Selo status={l.status} temMeta={Boolean(l.meta)} /></Table.Td>
                    <Table.Td data-label="Margem para comprar"><Margem linha={l} /></Table.Td>
                  </Table.Row>
                ))}
              </Table.Body>
            </Table>
            <p className="mt-ajuda">
              O realizado da divisão é o custo dela ÷ o faturamento dela. O salão é dividido pelos itens vendidos no PDV (bebida, sempre no Bar; eventos, no Buffet)
              e o Delivery leva a parte do custo da cozinha e da pizzaria proporcional ao que vendeu de comida
              {painel.divisoes?.fatiaDelivery != null && ` (${pct(Math.round(painel.divisoes.fatiaDelivery * 1000) / 10)} neste mês)`}.
            </p>
            {painel.divisoes && (painel.divisoes.comprasSemDivisao > 0 || painel.divisoes.pedidosSemDivisao > 0 || painel.divisoes.faturamentoNaoDividido > 0) && (
              <Alert tone="warning">
                {(painel.divisoes.comprasSemDivisao > 0 || painel.divisoes.pedidosSemDivisao > 0) && <>
                  <Money value={painel.divisoes.comprasSemDivisao} /> de compras
                  {painel.divisoes.pedidosSemDivisao > 0 && <> e <Money value={painel.divisoes.pedidosSemDivisao} /> em pedidos</>}
                  {" "}({painel.divisoes.produtosSemDivisao} {painel.divisoes.produtosSemDivisao === 1 ? "produto" : "produtos"}) ainda sem regra de rateio: entram no Geral, mas em nenhuma divisão.{" "}
                </>}
                {painel.divisoes.faturamentoNaoDividido > 0 && <><Money value={painel.divisoes.faturamentoNaoDividido} /> de faturamento sem divisão (canal desconhecido ou salão sem itens do PDV). </>}
                <button type="button" className="mt-link" aria-controls="mt-regras" onClick={abrirRegras}>Ver as regras de rateio</button>
              </Alert>
            )}
            </>}
          />

          <div className="mt-bloco">
            <div className="mt-bloco-cabeca">
              <h3>Últimos 6 meses (geral)</h3>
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
            {!historicoEmTabela ? <HistoricoGrafico historico={painel.historico} /> : (
            <Table className="mt-tabela" aria-label="Histórico de CMV contra a meta">
              <Table.Head>
                <Table.Row>
                  <Table.Th>Mês</Table.Th>
                  <Table.Th align="right">Faturamento</Table.Th>
                  <Table.Th align="right">Compras</Table.Th>
                  <Table.Th align="right">Realizado</Table.Th>
                  <Table.Th align="right">Meta</Table.Th>
                  <Table.Th>Situação</Table.Th>
                </Table.Row>
              </Table.Head>
              <Table.Body>
                {[...painel.historico].reverse().map((h) => (
                  <Table.Row key={h.mes}>
                    <Table.Td className="mt-titulo">{nomeDoMes(h.mes)}</Table.Td>
                    <Table.Td align="right" data-label="Faturamento"><Money value={h.faturamento} /></Table.Td>
                    <Table.Td align="right" data-label="Compras"><Money value={h.compras} /></Table.Td>
                    <Table.Td align="right" data-label="Realizado"><span className="mt-celula">{pct(h.realizadoPercentual)}<span className="mt-sub" title={DICA_BASE[h.base]}>{ROTULO_BASE[h.base]}</span></span></Table.Td>
                    <Table.Td align="right" data-label="Meta">{pct(h.alvoPercentual)}</Table.Td>
                    <Table.Td data-label="Situação"><Selo status={h.status} temMeta={h.alvoPercentual != null} /></Table.Td>
                  </Table.Row>
                ))}
              </Table.Body>
            </Table>
            )}
            </div>
          </div>
        </>
      )}

      <div className="mt-bloco" id="mt-regras">
        <div className="mt-bloco-cabeca">
          <h3 ref={tituloRegrasRef} tabIndex={-1}>Rateio do custo entre as divisões</h3>
          <button type="button" className="mt-link" aria-expanded={verRegras} onClick={() => setVerRegras((v) => !v)}>
            {verRegras ? "Esconder as regras" : "Ver e editar as regras"}
          </button>
        </div>
        {verRegras && <RegrasDivisao mes={mes} onMudou={() => void carregar()} />}
      </div>

      <div className="mt-bloco">
        <h3>Metas cadastradas</h3>
        {cadastro && cadastro.metas.length === 0 ? (
          <EmptyState title="Nenhuma meta cadastrada" description="Crie a meta geral do restaurante para o painel começar a classificar os meses." />
        ) : (
          cadastro && (
            <Table className="mt-tabela" aria-label="Metas cadastradas">
              <Table.Head>
                <Table.Row>
                  <Table.Th>Escopo</Table.Th>
                  <Table.Th align="right">Meta</Table.Th>
                  <Table.Th align="right">Alerta</Table.Th>
                  <Table.Th>Vigência</Table.Th>
                  <Table.Th>Observação</Table.Th>
                  <Table.Th align="right"><span className="mt-sr">Ações</span></Table.Th>
                </Table.Row>
              </Table.Head>
              <Table.Body>
                {cadastro.metas.map((m) => (
                  <Table.Row key={m.id}>
                    <Table.Td className="mt-titulo">{m.escopo === "GERAL" ? "Geral" : m.divisaoNome ?? "Setor (antigo)"}</Table.Td>
                    <Table.Td align="right" data-label="Meta">{pct(m.alvoPercentual)}</Table.Td>
                    <Table.Td align="right" data-label="Alerta">{pct(m.alertaPercentual)}</Table.Td>
                    <Table.Td data-label="Vigência">{m.vigenciaInicio.slice(0, 7).split("-").reverse().join("/")} até {m.vigenciaFim ? m.vigenciaFim.slice(0, 7).split("-").reverse().join("/") : "hoje"}</Table.Td>
                    <Table.Td data-label="Observação" className={m.observacao ? undefined : "mt-vazia"}>{m.observacao ?? ""}</Table.Td>
                    <Table.Td align="right">
                      <Button variant="secondary" size="sm" onClick={() => void remover(m.id)} aria-label={`Remover meta ${m.escopo === "GERAL" ? "geral" : m.divisaoNome ?? ""} de ${m.vigenciaInicio.slice(0, 7)}`}>
                        <Trash2 size={14} aria-hidden /> Remover
                      </Button>
                    </Table.Td>
                  </Table.Row>
                ))}
              </Table.Body>
            </Table>
          )
        )}
      </div>
    </section>
  );
}
