import { ArrowLeft, ListPlus, Pencil, Plus } from "lucide-react";
import { useCallback, useEffect, useState, type FormEvent, type ReactNode } from "react";
import { Link, useSearchParams } from "react-router-dom";

import { MODOS_PADRAO, pdv, type CadastrosDoPdv as Dados, type QuemAbreOTurno, type QuemFechaOCaixa, type SenhaNaSangria, type SetorDoPdv, type FichaNaMesa } from "../../api/pdv";
import { Alert, Button, EmptyState, Switch, Tabs, TextField, abaDoPainel, idDoPainel } from "../../design-system";
import { centavos, emTexto, reais } from "../../lib/dinheiro";
import "./pdv.css";
import { Aparelhos } from "./AparelhosEPessoas";
import { AvisoDoEu } from "./AvisoDoEu";
import { CORES_DOS_GRUPOS } from "./grupos";
import { PessoasEPapeis } from "./PessoasEPapeis";
import { ResumoDoPdv } from "./ResumoDoPdv";
import { useAcao } from "./useAcao";
import { useEuNoPdv } from "./useEuNoPdv";

const ABAS = [
  { value: "produtos", label: "Produtos" },
  { value: "ambientes", label: "Ambientes de produção" },
  { value: "categorias", label: "Grupos" },
  { value: "mesas", label: "Mesas" },
  { value: "modificadores", label: "Modificadores" },
  { value: "motivos", label: "Motivos" },
  { value: "tabelas", label: "Tabelas de preço" },
  { value: "pontos", label: "Pontos de caixa" },
  { value: "terminais", label: "Terminais" },
  { value: "aparelhos", label: "Aparelhos" },
  { value: "pessoas", label: "Pessoas e papéis" },
  { value: "resumo", label: "Resumo" },
  { value: "configuracao", label: "Configuração" },
] as const;
type Aba = (typeof ABAS)[number]["value"];
/** Mesas vão de 1 a 999, três dígitos (o servidor recusa fora disso). */
export const MESA_MAXIMA = 999;
const FAIXA_DAS_MESAS = `1 a ${MESA_MAXIMA}`;
const DIAS = ["Dom", "Seg", "Ter", "Qua", "Qui", "Sex", "Sáb"];
const TIPOS_PRODUTO = { UNITARIO: "Unidade", POR_PESSOA: "Por pessoa", FAIXA_HORARIO: "Faixa de horário", PESO: "Por quilo" } as const;

/** "12,50" → "12.50"; inválido ou negativo → null. */
export function valorParaEnvio(texto: string): string | null {
  const c = centavos(texto);
  return Number.isNaN(c) || c < 0 ? null : emTexto(c);
}

type Props<T> = { dados: Dados; podeEditar: boolean; aoSalvar: () => void; editar?: T };

/** `noAparelho`: na gestão do aparelho, sem o atalho de volta ao PDV do ERP. */
export function CadastrosDoPdv({ noAparelho = false }: { noAparelho?: boolean } = {}) {
  const quem = useEuNoPdv();
  const [parametros, setParametros] = useSearchParams();
  const [dados, setDados] = useState<Dados | null>(null);
  const { erro, rodar } = useAcao();
  // O que a pessoa faz aqui vem da pessoa do PDV (GET /pdv/eu), não da permissão do ERP. Carregando: nada liberado.
  const podeEditar = quem.pode("pdv-cadastros", "edit") || quem.pode("pdv-cadastros", "create");
  const podeConfigurar = quem.pode("pdv-cadastros", "admin");
  // "Pessoas e papéis" só existe para quem administra os cadastros do PDV.
  const abas = ABAS.filter((a) => a.value !== "pessoas" || podeConfigurar);
  const pedida = parametros.get("aba");
  const aba = (abas.some((a) => a.value === pedida) ? pedida : "produtos") as Aba;

  const carregar = useCallback(() => rodar(async () => setDados(await pdv.cadastros())), [rodar]);
  useEffect(() => { void carregar(); }, [carregar]);

  const comum = dados ? { dados, podeEditar, aoSalvar: () => void carregar() } : null;
  if (quem.erro) return <div className="pdv pdv-cadastros"><AvisoDoEu erro={quem.erro} aoTentarDeNovo={() => void quem.recarregar()} /></div>;
  return (
    <div className="pdv pdv-cadastros">
      <header className="pdv-barra">
        {!noAparelho && <Link className="pdv-link" to="/pdv"><ArrowLeft size={16} aria-hidden /> Voltar ao PDV</Link>}
        <h1>Cadastros do PDV</h1>
      </header>
      <Tabs tabs={[...abas]} value={aba} onChange={(v) => setParametros({ aba: v })} idBase="pdv-cad" aria-label="Cadastros do PDV" />
      <div id={idDoPainel("pdv-cad")} role="tabpanel" aria-labelledby={abaDoPainel("pdv-cad", aba)} className="pdv-cad-painel">
        {erro && <Alert tone="error">{erro}</Alert>}
        {(quem.carregando || (!dados && !erro)) && <p className="pdv-muted">Carregando…</p>}
        {!quem.carregando && <>
        {comum && aba === "produtos" && <Produtos {...comum} />}
        {comum && aba === "ambientes" && <Ambientes {...comum} />}
        {comum && aba === "categorias" && <Categorias {...comum} />}
        {comum && aba === "mesas" && <Mesas {...comum} />}
        {comum && aba === "modificadores" && <Modificadores {...comum} />}
        {comum && aba === "motivos" && <Motivos {...comum} />}
        {comum && aba === "tabelas" && <Tabelas {...comum} />}
        {comum && aba === "pontos" && <PontosDeCaixa {...comum} />}
        {comum && aba === "terminais" && <Terminais {...comum} />}
        {comum && aba === "aparelhos" && <Aparelhos terminais={comum.dados.terminais} podeGerir={podeConfigurar} />}
        {aba === "pessoas" && podeConfigurar && <PessoasEPapeis euId={quem.eu?.pessoa.id ?? null} />}
        {aba === "resumo" && <ResumoDoPdv podeGerir={podeConfigurar} />}
        {comum && aba === "configuracao" && <Configuracao {...comum} podeEditar={podeConfigurar} />}
        </>}
      </div>
    </div>
  );
}

/** Lista + formulário de um cadastro: "novo" abre vazio, uma linha abre com os dados dela. */
function useEdicao<T extends { id: string }>() {
  const [editando, setEditando] = useState<T | "novo" | null>(null);
  return { editando, novo: () => setEditando("novo"), editar: (r: T) => setEditando(r), fechar: () => setEditando(null) };
}

function Lista({ titulo, vazio, podeEditar, aoNovo, children, formulario, acaoExtra }: { titulo: string; vazio: boolean; podeEditar: boolean; aoNovo: () => void; children: ReactNode; formulario: ReactNode; acaoExtra?: ReactNode }) {
  return (
    <section className="pdv-cad">
      <div className="pdv-cad-topo">
        <h2>{titulo}</h2>
        {podeEditar && <div className="pdv-cad-botoes">{acaoExtra}<Button size="sm" leadingIcon={<Plus size={14} aria-hidden />} onClick={aoNovo}>Novo</Button></div>}
      </div>
      {formulario}
      {vazio ? <EmptyState title={`Nenhum registro em ${titulo.toLowerCase()}`} description={podeEditar ? "Use “Novo” para cadastrar." : "Peça a quem cuida dos cadastros do PDV."} /> : <ul className="pdv-cad-lista">{children}</ul>}
    </section>
  );
}

function Linha({ titulo, nome, detalhe, ativo, podeEditar, aoEditar }: { titulo: ReactNode; nome?: string; detalhe: ReactNode; ativo: boolean; podeEditar: boolean; aoEditar: () => void }) {
  return (
    <li className={ativo ? "" : "pdv-inativo"}>
      <div><strong>{titulo}</strong><small>{detalhe}{ativo ? "" : " · inativo"}</small></div>
      {podeEditar && <button type="button" className="pdv-icone" aria-label={`Editar ${nome ?? (typeof titulo === "string" ? titulo : "")}`} onClick={aoEditar}><Pencil size={15} aria-hidden /></button>}
    </li>
  );
}

function Formulario({ titulo, aoSalvar, aoCancelar, ocupado, erro, children }: { titulo: string; aoSalvar: () => void; aoCancelar: () => void; ocupado: boolean; erro: string | null; children: ReactNode }) {
  return (
    <form className="pdv-cartao pdv-form" onSubmit={(e: FormEvent) => { e.preventDefault(); aoSalvar(); }} aria-label={titulo}>
      <h3>{titulo}</h3>
      {children}
      {erro && <Alert tone="error">{erro}</Alert>}
      <div className="pdv-acoes">
        <Button type="button" variant="secondary" onClick={aoCancelar}>Cancelar</Button>
        <Button type="submit" disabled={ocupado}>{ocupado ? "Salvando…" : "Salvar"}</Button>
      </div>
    </form>
  );
}

function CampoAtivo({ ativo, aoMudar }: { ativo: boolean; aoMudar: (v: boolean) => void }) {
  return <label className="pdv-campo pdv-campo-linha"><Switch checked={ativo} onChange={aoMudar} label="Ativo" /> <span>Ativo</span></label>;
}

const TIPOS_DE_MOTIVO = { CANCELAMENTO: "Cancelamento", DESCONTO: "Desconto", CORTESIA: "Cortesia", CORRECAO_PAGAMENTO: "Correção de pagamento" } as const;
type Motivo = NonNullable<Dados["motivos"]>[number];
function Motivos({ dados, podeEditar, aoSalvar }: Props<Motivo>) {
  const { editando, novo, editar, fechar } = useEdicao<Motivo>();
  const motivos = dados.motivos ?? [];
  return (
    <Lista titulo="Motivos de cancelamento, desconto e cortesia" vazio={motivos.length === 0} podeEditar={podeEditar} aoNovo={novo}
      formulario={editando && <FormMotivo key={editando === "novo" ? "novo" : editando.id} registro={editando === "novo" ? null : editando} aoFechar={fechar} aoSalvar={() => { fechar(); aoSalvar(); }} />}>
      {motivos.map((m) => <Linha key={m.id} titulo={m.nome} nome={`${m.nome} (${TIPOS_DE_MOTIVO[m.tipo]})`} ativo={m.ativo} podeEditar={podeEditar} aoEditar={() => editar(m)} detalhe={TIPOS_DE_MOTIVO[m.tipo]} />)}
    </Lista>
  );
}

function FormMotivo({ registro, aoFechar, aoSalvar }: { registro: Motivo | null; aoFechar: () => void; aoSalvar: () => void }) {
  const [f, setF] = useState({ tipo: registro?.tipo ?? "CANCELAMENTO", nome: registro?.nome ?? "", ativo: registro?.ativo ?? true });
  const { ocupado, erro, setErro, rodar } = useAcao();
  const salvar = async () => {
    if (f.nome.trim().length < 3) return setErro("Informe o motivo com pelo menos 3 letras.");
    const ok = await rodar(() => pdv.salvar("motivos", registro?.id ?? null, { tipo: f.tipo, nome: f.nome.trim(), ativo: f.ativo }));
    if (ok !== null) aoSalvar();
  };
  return (
    <Formulario titulo={registro ? `Editar ${registro.nome}` : "Novo motivo"} aoSalvar={() => void salvar()} aoCancelar={aoFechar} ocupado={ocupado} erro={erro}>
      <label className="pdv-campo">
        <span>Para</span>
        <select value={f.tipo} disabled={Boolean(registro)} onChange={(e) => setF({ ...f, tipo: e.target.value as Motivo["tipo"] })}>
          {Object.entries(TIPOS_DE_MOTIVO).map(([v, r]) => <option key={v} value={v}>{r}</option>)}
        </select>
      </label>
      <TextField label="Motivo" value={f.nome} maxLength={60} onChange={(e) => setF({ ...f, nome: e.target.value })} autoFocus />
      <CampoAtivo ativo={f.ativo} aoMudar={(ativo) => setF({ ...f, ativo })} />
    </Formulario>
  );
}

type Produto = Dados["produtos"][number];
function Produtos({ dados, podeEditar, aoSalvar }: Props<Produto>) {
  const { editando, novo, editar, fechar } = useEdicao<Produto>();
  return (
    <Lista titulo="Produtos" vazio={dados.produtos.length === 0} podeEditar={podeEditar} aoNovo={novo}
      formulario={editando && <FormProduto key={editando === "novo" ? "novo" : editando.id} registro={editando === "novo" ? null : editando} dados={dados} aoFechar={fechar} aoSalvar={() => { fechar(); aoSalvar(); }} />}>
      {dados.produtos.map((p) => (
        <Linha key={p.id} titulo={p.nome} ativo={p.ativo} podeEditar={podeEditar} aoEditar={() => editar(p)}
          detalhe={`código ${p.codigo}${p.atalho ? ` · atalho ${p.atalho}` : ""} · ${p.categoria} · ${TIPOS_PRODUTO[p.tipo as keyof typeof TIPOS_PRODUTO] ?? p.tipo} · ${reais(p.precoBase)}${p.esgotado ? " · ESGOTADO" : ""}${p.producaoAtiva ? ` · produção: ${dados.ambientes.find((a) => a.id === p.ambienteProducaoId)?.nome ?? "?"}` : ""}`} />
      ))}
    </Lista>
  );
}

function FormProduto({ registro, dados, aoFechar, aoSalvar }: { registro: Produto | null; dados: Dados; aoFechar: () => void; aoSalvar: () => void }) {
  const [f, setF] = useState({
    nome: registro?.nome ?? "", categoriaId: registro?.categoriaId ?? "", tipo: registro?.tipo ?? "UNITARIO", preco: registro ? registro.precoBase.replace(".", ",") : "",
    atalho: registro?.atalho ?? "", ativo: registro?.ativo ?? true, producaoAtiva: registro?.producaoAtiva ?? false, ambienteProducaoId: registro?.ambienteProducaoId ?? "",
  });
  // Ambiente desativado continua na lista só para o produto que já o usa.
  const ambientes = dados.ambientes.filter((a) => a.ativo || a.id === registro?.ambienteProducaoId);
  const { ocupado, erro, setErro, rodar } = useAcao();
  const salvar = async () => {
    const precoBase = valorParaEnvio(f.preco);
    if (!precoBase) return setErro("Informe o preço, por exemplo 39,90.");
    if (!f.categoriaId) return setErro("Escolha o grupo.");
    if (f.producaoAtiva && !f.ambienteProducaoId) return setErro("Escolha o ambiente de produção (ex.: Cozinha).");
    const ok = await rodar(() => pdv.salvar("produtos", registro?.id ?? null, {
      nome: f.nome.trim(), categoriaId: f.categoriaId, tipo: f.tipo, precoBase, ativo: f.ativo,
      atalho: f.atalho.trim() || null, dishId: registro?.dishId ?? null, productId: registro?.productId ?? null,
      producaoAtiva: f.producaoAtiva, ambienteProducaoId: f.ambienteProducaoId || null,
    }));
    if (ok !== null) aoSalvar();
  };
  return (
    <Formulario titulo={registro ? `Editar ${registro.nome}` : "Novo produto"} aoSalvar={() => void salvar()} aoCancelar={aoFechar} ocupado={ocupado} erro={erro}>
      <div className="pdv-linha-campos">
        <TextField label="Código" value={registro?.codigo ?? ""} placeholder="Automático" readOnly hint={registro ? "Não muda" : "O próximo número, ao salvar"} />
        <TextField label="Atalho (opcional)" value={f.atalho} maxLength={10} onChange={(e) => setF({ ...f, atalho: e.target.value })} hint="Com letra (ex.: pe); número é o código" />
      </div>
      <TextField label="Nome" value={f.nome} maxLength={120} onChange={(e) => setF({ ...f, nome: e.target.value })} autoFocus />
      <div className="pdv-linha-campos">
        <label className="pdv-campo">
          <span>Grupo</span>
          <select value={f.categoriaId} onChange={(e) => setF({ ...f, categoriaId: e.target.value })}>
            <option value="" disabled>{dados.categorias.length ? "Escolha" : "Nenhum grupo ativo"}</option>
            {dados.categorias.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
        </label>
        <label className="pdv-campo">
          <span>Tipo de venda</span>
          <select value={f.tipo} onChange={(e) => setF({ ...f, tipo: e.target.value })}>
            {Object.entries(TIPOS_PRODUTO).map(([v, r]) => <option key={v} value={v}>{r}</option>)}
          </select>
        </label>
        <TextField label={f.tipo === "PESO" ? "Preço por kg (R$)" : "Preço (R$)"} inputMode="decimal" value={f.preco} onChange={(e) => setF({ ...f, preco: e.target.value })} />
      </div>
      {dados.categorias.length === 0 && <Alert tone="warning">Não há grupo ativo. Cadastre um na aba Grupos antes de criar produtos.</Alert>}
      <div className="pdv-linha-campos">
        <label className="pdv-campo pdv-campo-linha">
          <Switch checked={f.producaoAtiva} onChange={(producaoAtiva) => setF({ ...f, producaoAtiva })} label="Produção" /> <span>Produção</span>
        </label>
        {f.producaoAtiva && (
          <label className="pdv-campo">
            <span>Ambiente de produção</span>
            <select value={f.ambienteProducaoId} onChange={(e) => setF({ ...f, ambienteProducaoId: e.target.value })}>
              <option value="" disabled>{ambientes.length ? "Escolha" : "Nenhum ambiente cadastrado"}</option>
              {ambientes.map((a) => <option key={a.id} value={a.id}>{a.nome}{a.impressoraHost ? "" : " (sem impressora)"}</option>)}
            </select>
          </label>
        )}
      </div>
      {f.producaoAtiva && <p className="pdv-muted">Ao lançar, o item sai na comanda de produção do ambiente; se for cancelado depois, sai a comanda de cancelamento.</p>}
      <CampoAtivo ativo={f.ativo} aoMudar={(ativo) => setF({ ...f, ativo })} />
    </Formulario>
  );
}

type Ambiente = Dados["ambientes"][number];
function Ambientes({ dados, podeEditar, aoSalvar }: Props<Ambiente>) {
  const { editando, novo, editar, fechar } = useEdicao<Ambiente>();
  const [teste, setTeste] = useState<{ id: string; texto: string; ok: boolean } | null>(null);
  const { rodar } = useAcao();
  const usam = (id: string) => dados.produtos.filter((p) => p.producaoAtiva && p.ambienteProducaoId === id).length;
  const testar = async (a: Ambiente) => {
    const r = await rodar(() => pdv.testarAmbiente(a.id));
    if (r) setTeste({ id: a.id, ok: r.ok, texto: r.ok ? `Teste enviado à impressora do ${a.nome}.` : `A impressora do ${a.nome} não imprimiu: ${r.erro}.` });
  };
  return (
    <Lista titulo="Ambientes de produção" vazio={dados.ambientes.length === 0} podeEditar={podeEditar} aoNovo={novo}
      formulario={editando && <FormAmbiente key={editando === "novo" ? "novo" : editando.id} registro={editando === "novo" ? null : editando} aoFechar={fechar} aoSalvar={() => { fechar(); aoSalvar(); }} />}>
      {dados.ambientes.map((a) => (
        <li key={a.id} className={a.ativo ? "" : "pdv-inativo"}>
          <div>
            <strong>{a.nome}</strong>
            <small>{a.impressoraHost ? `impressora ${a.impressoraHost}:${a.impressoraPorta}` : "sem impressora"} · {produtosDoGrupo(usam(a.id))}{a.ativo ? "" : " · inativo"}</small>
            {teste?.id === a.id && <Alert tone={teste.ok ? "success" : "error"}>{teste.texto}</Alert>}
          </div>
          {podeEditar && a.impressoraHost && <Button size="sm" variant="secondary" onClick={() => void testar(a)}>Testar impressão</Button>}
          {podeEditar && <button type="button" className="pdv-icone" aria-label={`Editar ${a.nome}`} onClick={() => editar(a)}><Pencil size={15} aria-hidden /></button>}
        </li>
      ))}
    </Lista>
  );
}

/** 192.168.x.x, 10.x.x.x ou 172.16–31.x.x: a térmica fica na rede do restaurante. */
const IP_DA_REDE = /^(10\.\d{1,3}|172\.(1[6-9]|2\d|3[01])|192\.168)\.\d{1,3}\.\d{1,3}$/;
function FormAmbiente({ registro, aoFechar, aoSalvar }: { registro: Ambiente | null; aoFechar: () => void; aoSalvar: () => void }) {
  const [f, setF] = useState({ nome: registro?.nome ?? "", host: registro?.impressoraHost ?? "", porta: String(registro?.impressoraPorta ?? 9100), ativo: registro?.ativo ?? true });
  const { ocupado, erro, setErro, rodar } = useAcao();
  const salvar = async () => {
    if (f.nome.trim().length < 2) return setErro("Informe o nome do ambiente (ex.: Cozinha).");
    const host = f.host.trim();
    if (host && !IP_DA_REDE.test(host)) return setErro("Informe o IP da impressora na rede do restaurante, por exemplo 192.168.0.50.");
    const porta = Number(f.porta);
    if (!Number.isInteger(porta) || porta < 9100 || porta > 9109) return setErro("Porta das térmicas: 9100 a 9109.");
    const ok = await rodar(() => pdv.salvar("ambientes", registro?.id ?? null, { nome: f.nome.trim(), impressoraHost: host || null, impressoraPorta: porta, ativo: f.ativo }));
    if (ok !== null) aoSalvar();
  };
  return (
    <Formulario titulo={registro ? `Editar ${registro.nome}` : "Novo ambiente de produção"} aoSalvar={() => void salvar()} aoCancelar={aoFechar} ocupado={ocupado} erro={erro}>
      <TextField label="Nome" value={f.nome} maxLength={40} onChange={(e) => setF({ ...f, nome: e.target.value })} placeholder="Ex.: Cozinha" autoFocus />
      <div className="pdv-linha-campos">
        <TextField label="IP da impressora" value={f.host} maxLength={15} inputMode="decimal" onChange={(e) => setF({ ...f, host: e.target.value })} placeholder="192.168.0.50" hint="Vazio: a comanda espera e sai quando cadastrar" />
        <TextField label="Porta" value={f.porta} maxLength={4} inputMode="numeric" onChange={(e) => setF({ ...f, porta: e.target.value })} hint="9100 a 9109 (quase sempre 9100)" />
      </div>
      <CampoAtivo ativo={f.ativo} aoMudar={(ativo) => setF({ ...f, ativo })} />
    </Formulario>
  );
}

type Categoria = Dados["categoriasDoPdv"][number];
const NOME_DO_SETOR: Record<SetorDoPdv, string> = { BAR: "Bar", COZINHA: "Cozinha", OUTROS: "Outros" };

/** O setor que vale para o grupo `id`: o dele ou o do primeiro grupo de cima que tiver (mesma regra do servidor). */
function setorQueVale(todos: Categoria[], id: string): SetorDoPdv | null {
  const vistos = new Set<string>();
  for (let g = todos.find((x) => x.id === id); g && !vistos.has(g.id); g = todos.find((x) => x.id === g?.paiId)) {
    if (g.setor) return g.setor;
    vistos.add(g.id);
  }
  return null;
}
const textoDoSetor = (setor: SetorDoPdv | null) => (setor ? `setor ${NOME_DO_SETOR[setor]}` : "sem setor");
const produtosDoGrupo = (n: number) => (n === 0 ? "nenhum produto" : n === 1 ? "1 produto" : `${n} produtos`);

/**
 * Grupos da venda, em árvore (sem limite de níveis): cada um com código automático, ordem manual e cor opcional.
 * Os que vieram do cardápio do ERP continuam aqui, editados no PDV.
 */
function Categorias({ dados, podeEditar, aoSalvar }: Props<Categoria>) {
  const { editando, novo, editar, fechar } = useEdicao<Categoria>();
  return (
    <Lista titulo="Grupos" vazio={dados.categoriasDoPdv.length === 0} podeEditar={podeEditar} aoNovo={novo}
      formulario={editando && <FormCategoria key={editando === "novo" ? "novo" : editando.id} registro={editando === "novo" ? null : editando} todos={dados.categoriasDoPdv} aoFechar={fechar} aoSalvar={() => { fechar(); aoSalvar(); }} />}>
      {dados.categoriasDoPdv.map((c) => (
        <Linha key={c.id} nome={c.nome} ativo={c.ativa} podeEditar={podeEditar} aoEditar={() => editar(c)}
          titulo={<span className="pdv-grupo-titulo" style={{ paddingInlineStart: `${Math.min(c.nivel, 6) * 1.25}rem` }}>
            <span className="pdv-grupo-cor" style={c.cor ? { background: c.cor } : undefined} aria-hidden />{c.nome}
          </span>}
          detalhe={`código ${c.codigo} · ordem ${c.ordem} · ${produtosDoGrupo(c.produtos)}${c.nivel > 0 ? ` · em ${c.caminho.slice(0, c.caminho.length - c.nome.length - 3)}` : ""}${c.veioDoErp ? " · veio do cardápio do ERP" : ""} · ${textoDoSetor(setorQueVale(dados.categoriasDoPdv, c.id))}`} />
      ))}
    </Lista>
  );
}

/** Os grupos que podem ficar em cima deste: todos, menos ele mesmo e os que estão dentro dele. */
export function paisPossiveis(todos: Categoria[], id: string | null): Categoria[] {
  if (!id) return todos;
  const fora = new Set([id]);
  for (let mudou = true; mudou;) {
    mudou = false;
    for (const g of todos) if (g.paiId && fora.has(g.paiId) && !fora.has(g.id)) { fora.add(g.id); mudou = true; }
  }
  return todos.filter((g) => !fora.has(g.id));
}

function FormCategoria({ registro, todos, aoFechar, aoSalvar }: { registro: Categoria | null; todos: Categoria[]; aoFechar: () => void; aoSalvar: () => void }) {
  const [f, setF] = useState({ nome: registro?.nome ?? "", paiId: registro?.paiId ?? "", ordem: "", ativa: registro?.ativa ?? true, cor: registro?.cor ?? "", setor: registro?.setor ?? "" });
  const { ocupado, erro, setErro, rodar } = useAcao();
  const pais = paisPossiveis(todos, registro?.id ?? null);
  // Ordem sugerida: depois do último irmão no mesmo nível.
  const proxima = Math.max(0, ...todos.filter((g) => (g.paiId ?? "") === f.paiId && g.id !== registro?.id).map((g) => g.ordem)) + 1;
  const ordemTexto = f.ordem || String(registro && (registro.paiId ?? "") === f.paiId ? registro.ordem : proxima);
  const setorDeCima = f.paiId ? setorQueVale(todos, f.paiId) : null;
  const semSetorProprio = !f.paiId ? "Sem setor" : `O mesmo do grupo de cima (${setorDeCima ? NOME_DO_SETOR[setorDeCima] : "sem setor"})`;
  const temSubgrupoAtivo = Boolean(registro && todos.some((g) => g.paiId === registro.id && g.ativa));
  const salvar = async () => {
    const nome = f.nome.trim();
    if (nome.length < 2) return setErro("Informe o nome do grupo.");
    const ordem = Number(ordemTexto || "0");
    if (!Number.isInteger(ordem) || ordem > 9999) return setErro("Ordem: de 0 a 9999.");
    const ok = await rodar(() => pdv.salvar("categorias", registro?.id ?? null, { nome, ordem, ativa: f.ativa, paiId: f.paiId || null, cor: f.cor || null, setor: f.setor || null }));
    if (ok !== null) aoSalvar();
  };
  return (
    <Formulario titulo={registro ? `Editar ${registro.nome}` : "Novo grupo"} aoSalvar={() => void salvar()} aoCancelar={aoFechar} ocupado={ocupado} erro={erro}>
      <div className="pdv-linha-campos">
        <TextField label="Nome" value={f.nome} maxLength={60} onChange={(e) => setF({ ...f, nome: e.target.value })} placeholder="Ex.: Bebidas" autoFocus />
        <TextField label="Código" value={registro ? String(registro.codigo) : ""} placeholder="Automático" readOnly hint={registro ? "Não muda" : "O próximo número, ao salvar"} />
      </div>
      <div className="pdv-linha-campos">
        <label className="pdv-campo">
          <span>Dentro do grupo</span>
          <select value={f.paiId} onChange={(e) => setF({ ...f, paiId: e.target.value, ordem: "" })}>
            <option value="">Nenhum (grupo principal)</option>
            {pais.map((g) => <option key={g.id} value={g.id} disabled={!g.ativa && g.id !== registro?.paiId}>{g.caminho}{g.ativa ? "" : " (inativo)"}</option>)}
          </select>
        </label>
        <TextField label="Ordem na tela" inputMode="numeric" value={ordemTexto} onChange={(e) => setF({ ...f, ordem: e.target.value.replace(/\D/g, "") })} />
      </div>
      <label className="pdv-campo">
        <span>Setor nos relatórios</span>
        <select value={f.setor} onChange={(e) => setF({ ...f, setor: e.target.value as SetorDoPdv | "" })}>
          <option value="">{semSetorProprio}</option>
          {Object.entries(NOME_DO_SETOR).map(([valor, nome]) => <option key={valor} value={valor}>{nome}</option>)}
        </select>
      </label>
      <fieldset className="pdv-segmentos pdv-cores">
        <legend>Cor do bloco na venda</legend>
        <label className={f.cor === "" ? "ativo" : ""}><input type="radio" name="pdv-grupo-cor" checked={f.cor === ""} onChange={() => setF({ ...f, cor: "" })} /> Sem cor</label>
        {CORES_DOS_GRUPOS.map((c) => (
          <label key={c.valor} className={f.cor === c.valor ? "ativo" : ""} title={c.nome}>
            <input type="radio" name="pdv-grupo-cor" checked={f.cor === c.valor} onChange={() => setF({ ...f, cor: c.valor })} aria-label={c.nome} />
            <span className="pdv-grupo-cor" style={{ background: c.valor }} aria-hidden />
          </label>
        ))}
      </fieldset>
      {registro && !f.ativa && temSubgrupoAtivo && (
        <Alert tone="warning">Este grupo tem subgrupo ativo. Desative ou mova os subgrupos antes.</Alert>
      )}
      {registro && !f.ativa && registro.produtos > 0 && (
        <Alert tone="info">Os produtos que já usam este grupo continuam com ele; ele sai da venda e da lista de novos produtos.</Alert>
      )}
      <CampoAtivo ativo={f.ativa} aoMudar={(ativa) => setF({ ...f, ativa })} />
    </Formulario>
  );
}

type Mesa = Dados["mesas"][number];
/** Primeiro número livre da faixa, para sugerir na mesa nova; vazio se todas já existem. */
export function proximaMesaLivre(numeros: number[]): number | null {
  const usados = new Set(numeros);
  for (let n = 1; n <= MESA_MAXIMA; n += 1) if (!usados.has(n)) return n;
  return null;
}

function Mesas({ dados, podeEditar, aoSalvar }: Props<Mesa>) {
  const { editando, novo, editar, fechar } = useEdicao<Mesa>();
  const [emLote, setEmLote] = useState(false);
  const [aviso, setAviso] = useState<string | null>(null);
  const abrirNova = () => { setEmLote(false); setAviso(null); novo(); };
  const abrirLote = () => { fechar(); setAviso(null); setEmLote(true); };
  const abrirEdicao = (m: Mesa) => { setEmLote(false); setAviso(null); editar(m); };
  const livre = proximaMesaLivre(dados.mesas.map((m) => m.numero));
  const formulario = emLote
    ? <FormLoteDeMesas inicio={livre} aoFechar={() => setEmLote(false)} aoSalvar={(texto) => { setEmLote(false); setAviso(texto); aoSalvar(); }} />
    : editando && <FormMesa key={editando === "novo" ? "novo" : editando.id} registro={editando === "novo" ? null : editando} proximo={livre} aoFechar={fechar} aoSalvar={() => { fechar(); aoSalvar(); }} />;
  return (
    <Lista titulo="Mesas" vazio={dados.mesas.length === 0} podeEditar={podeEditar} aoNovo={abrirNova}
      acaoExtra={<Button size="sm" variant="secondary" leadingIcon={<ListPlus size={14} aria-hidden />} onClick={abrirLote}>Cadastrar várias</Button>}
      formulario={<>{aviso && <Alert tone="success">{aviso}</Alert>}{formulario}</>}>
      {dados.mesas.map((m) => <Linha key={m.id} titulo={`Mesa ${m.numero}`} ativo={m.ativa} podeEditar={podeEditar} aoEditar={() => abrirEdicao(m)} detalhe={`${m.nome ?? "sem apelido"}${m.capacidade ? ` · ${m.capacidade} lugares` : ""}`} />)}
    </Lista>
  );
}

/** Número de mesa digitado: inteiro da faixa, senão null. */
export function numeroDeMesa(texto: string): number | null {
  const n = Number(texto);
  return texto !== "" && Number.isInteger(n) && n >= 1 && n <= MESA_MAXIMA ? n : null;
}

/** Lugares digitados: vazio → null; inteiro de 1 a 99; senão undefined (inválido). */
function lugaresDaMesa(texto: string): number | null | undefined {
  if (!texto) return null;
  const n = Number(texto);
  return Number.isInteger(n) && n >= 1 && n <= 99 ? n : undefined;
}

function FormMesa({ registro, proximo, aoFechar, aoSalvar }: { registro: Mesa | null; proximo: number | null; aoFechar: () => void; aoSalvar: () => void }) {
  const [f, setF] = useState({ numero: String(registro?.numero ?? proximo ?? ""), nome: registro?.nome ?? "", capacidade: registro?.capacidade ? String(registro.capacidade) : "", ativa: registro?.ativa ?? true });
  const { ocupado, erro, setErro, rodar } = useAcao();
  const salvar = async () => {
    const numero = numeroDeMesa(f.numero);
    if (numero === null) return setErro(`O número da mesa vai de ${FAIXA_DAS_MESAS}.`);
    const capacidade = lugaresDaMesa(f.capacidade);
    if (capacidade === undefined) return setErro("Lugares: de 1 a 99.");
    const ok = await rodar(() => pdv.salvar("mesas", registro?.id ?? null, { numero, nome: f.nome.trim() || null, capacidade, ativa: f.ativa }));
    if (ok !== null) aoSalvar();
  };
  return (
    <Formulario titulo={registro ? `Editar mesa ${registro.numero}` : "Nova mesa"} aoSalvar={() => void salvar()} aoCancelar={aoFechar} ocupado={ocupado} erro={erro}>
      <div className="pdv-linha-campos">
        <TextField label={`Número (${FAIXA_DAS_MESAS})`} inputMode="numeric" maxLength={3} value={f.numero} onChange={(e) => setF({ ...f, numero: e.target.value.replace(/\D/g, "") })} autoFocus />
        <TextField label="Lugares (opcional)" inputMode="numeric" value={f.capacidade} onChange={(e) => setF({ ...f, capacidade: e.target.value.replace(/\D/g, "") })} />
      </div>
      <TextField label="Apelido (opcional)" value={f.nome} maxLength={40} onChange={(e) => setF({ ...f, nome: e.target.value })} placeholder="Ex.: varanda" />
      <CampoAtivo ativo={f.ativa} aoMudar={(ativa) => setF({ ...f, ativa })} />
    </Formulario>
  );
}

// A faixa começa vazia no fim: um Enter distraído não cria dezenas de mesas.
function FormLoteDeMesas({ inicio, aoFechar, aoSalvar }: { inicio: number | null; aoFechar: () => void; aoSalvar: (aviso: string) => void }) {
  const [f, setF] = useState({ de: inicio ? String(inicio) : "", ate: "", capacidade: "" });
  const { ocupado, erro, setErro, rodar } = useAcao();
  const de = numeroDeMesa(f.de);
  const ate = numeroDeMesa(f.ate);
  const faixaOk = de !== null && ate !== null && de <= ate;
  const salvar = async () => {
    if (de === null || ate === null) return setErro(`As mesas vão de ${FAIXA_DAS_MESAS}.`);
    if (de > ate) return setErro("O número inicial não pode passar do final.");
    const capacidade = lugaresDaMesa(f.capacidade);
    if (capacidade === undefined) return setErro("Lugares: de 1 a 99.");
    const r = await rodar(() => pdv.mesasEmLote({ de, ate, capacidade }));
    if (!r) return;
    const criadas = r.criadas === 1 ? "1 mesa criada" : `${r.criadas} mesas criadas`;
    const existentes = r.jaExistiam === 1 ? "1 já existia e ficou como estava" : `${r.jaExistiam} já existiam e ficaram como estavam`;
    aoSalvar(r.jaExistiam ? `${criadas}; ${existentes}.` : `${criadas}.`);
  };
  const campo = (chave: "de" | "ate" | "capacidade") => (e: { target: { value: string } }) => setF({ ...f, [chave]: e.target.value.replace(/\D/g, "") });
  return (
    <Formulario titulo="Cadastrar várias mesas" aoSalvar={() => void salvar()} aoCancelar={aoFechar} ocupado={ocupado} erro={erro}>
      <div className="pdv-linha-campos">
        <TextField label="Da mesa" inputMode="numeric" maxLength={3} value={f.de} onChange={campo("de")} autoFocus />
        <TextField label="Até a mesa" inputMode="numeric" maxLength={3} value={f.ate} onChange={campo("ate")} />
        <TextField label="Lugares (opcional)" inputMode="numeric" maxLength={2} value={f.capacidade} onChange={campo("capacidade")} />
      </div>
      <p className="pdv-muted">{faixaOk ? `Cria as mesas de ${de} a ${ate} que ainda não existem. As que já existem ficam como estão.` : `As mesas vão de ${FAIXA_DAS_MESAS}.`}</p>
    </Formulario>
  );
}

type Modificador = Dados["modificadores"][number];
function Modificadores({ dados, podeEditar, aoSalvar }: Props<Modificador>) {
  const { editando, novo, editar, fechar } = useEdicao<Modificador>();
  const alvo = (m: Modificador) => m.produtoId ? dados.produtos.find((p) => p.id === m.produtoId)?.nome ?? "produto" : `grupo ${dados.categorias.find((c) => c.id === m.categoriaId)?.name ?? ""}`;
  return (
    <Lista titulo="Modificadores" vazio={dados.modificadores.length === 0} podeEditar={podeEditar} aoNovo={novo}
      formulario={editando && <FormModificador key={editando === "novo" ? "novo" : editando.id} registro={editando === "novo" ? null : editando} dados={dados} aoFechar={fechar} aoSalvar={() => { fechar(); aoSalvar(); }} />}>
      {dados.modificadores.map((m) => <Linha key={m.id} titulo={m.descricao} ativo={m.ativo} podeEditar={podeEditar} aoEditar={() => editar(m)} detalhe={`${alvo(m)} · ${centavos(m.precoAdicional) > 0 ? `+${reais(m.precoAdicional)}` : "sem custo"}`} />)}
    </Lista>
  );
}

function FormModificador({ registro, dados, aoFechar, aoSalvar }: { registro: Modificador | null; dados: Dados; aoFechar: () => void; aoSalvar: () => void }) {
  const [f, setF] = useState({ vinculo: registro?.categoriaId ? "categoria" : "produto", alvoId: registro?.produtoId ?? registro?.categoriaId ?? "", descricao: registro?.descricao ?? "", preco: registro ? registro.precoAdicional.replace(".", ",") : "0", ativo: registro?.ativo ?? true });
  const { ocupado, erro, setErro, rodar } = useAcao();
  const opcoes = f.vinculo === "produto" ? dados.produtos.map((p) => ({ id: p.id, nome: p.nome })) : dados.categorias.map((c) => ({ id: c.id, nome: c.name }));
  const salvar = async () => {
    const precoAdicional = valorParaEnvio(f.preco || "0");
    if (precoAdicional === null) return setErro("Preço adicional inválido.");
    if (!f.alvoId) return setErro(f.vinculo === "produto" ? "Escolha o produto." : "Escolha o grupo.");
    const ok = await rodar(() => pdv.salvar("modificadores", registro?.id ?? null, {
      produtoId: f.vinculo === "produto" ? f.alvoId : null, categoriaId: f.vinculo === "categoria" ? f.alvoId : null, descricao: f.descricao.trim(), precoAdicional, ativo: f.ativo,
    }));
    if (ok !== null) aoSalvar();
  };
  return (
    <Formulario titulo={registro ? `Editar ${registro.descricao}` : "Novo modificador"} aoSalvar={() => void salvar()} aoCancelar={aoFechar} ocupado={ocupado} erro={erro}>
      <TextField label="Descrição" value={f.descricao} maxLength={60} onChange={(e) => setF({ ...f, descricao: e.target.value })} placeholder="Ex.: sem cebola, ao ponto, borda recheada" autoFocus />
      <fieldset className="pdv-segmentos">
        <legend>Vale para</legend>
        <label className={f.vinculo === "produto" ? "ativo" : ""}><input type="radio" name="pdv-mod-vinculo" checked={f.vinculo === "produto"} onChange={() => setF({ ...f, vinculo: "produto", alvoId: "" })} /> Um produto</label>
        <label className={f.vinculo === "categoria" ? "ativo" : ""}><input type="radio" name="pdv-mod-vinculo" checked={f.vinculo === "categoria"} onChange={() => setF({ ...f, vinculo: "categoria", alvoId: "" })} /> Um grupo</label>
      </fieldset>
      <div className="pdv-linha-campos">
        <label className="pdv-campo">
          <span>{f.vinculo === "produto" ? "Produto" : "Grupo"}</span>
          <select value={f.alvoId} onChange={(e) => setF({ ...f, alvoId: e.target.value })}>
            <option value="" disabled>{opcoes.length ? "Escolha" : f.vinculo === "produto" ? "Nenhum produto cadastrado" : "Nenhum grupo ativo"}</option>
            {opcoes.map((o) => <option key={o.id} value={o.id}>{o.nome}</option>)}
          </select>
        </label>
        <TextField label="Preço adicional (R$)" inputMode="decimal" value={f.preco} onChange={(e) => setF({ ...f, preco: e.target.value })} />
      </div>
      <CampoAtivo ativo={f.ativo} aoMudar={(ativo) => setF({ ...f, ativo })} />
    </Formulario>
  );
}

type Tabela = Dados["tabelas"][number];
function Tabelas({ dados, podeEditar, aoSalvar }: Props<Tabela>) {
  const { editando, novo, editar, fechar } = useEdicao<Tabela>();
  return (
    <Lista titulo="Tabelas de preço" vazio={dados.tabelas.length === 0} podeEditar={podeEditar} aoNovo={novo}
      formulario={editando && <FormTabela key={editando === "novo" ? "novo" : editando.id} registro={editando === "novo" ? null : editando} dados={dados} aoFechar={fechar} aoSalvar={() => { fechar(); aoSalvar(); }} />}>
      {dados.tabelas.map((t) => <Linha key={t.id} titulo={t.nome} ativo={t.ativa} podeEditar={podeEditar} aoEditar={() => editar(t)} detalhe={`${t.diasSemana.map((d) => DIAS[d]).join(", ")} · ${t.horaInicio}–${t.horaFim} · ${t.itens.length} produto(s)`} />)}
    </Lista>
  );
}

function FormTabela({ registro, dados, aoFechar, aoSalvar }: { registro: Tabela | null; dados: Dados; aoFechar: () => void; aoSalvar: () => void }) {
  const [f, setF] = useState({ nome: registro?.nome ?? "", dias: registro?.diasSemana ?? [1, 2, 3, 4, 5], inicio: registro?.horaInicio ?? "11:00", fim: registro?.horaFim ?? "15:00", ativa: registro?.ativa ?? true });
  const [precos, setPrecos] = useState<Record<string, string>>(() => Object.fromEntries((registro?.itens ?? []).map((i) => [i.produtoId, i.preco.replace(".", ",")])));
  const { ocupado, erro, setErro, rodar } = useAcao();
  const salvar = async () => {
    const itens: Array<{ produtoId: string; preco: string }> = [];
    for (const [produtoId, texto] of Object.entries(precos)) {
      if (!texto.trim()) continue;
      const preco = valorParaEnvio(texto);
      if (!preco) return setErro(`Preço inválido em ${dados.produtos.find((p) => p.id === produtoId)?.nome ?? "um produto"}.`);
      itens.push({ produtoId, preco });
    }
    if (f.dias.length === 0) return setErro("Escolha ao menos um dia.");
    const ok = await rodar(() => pdv.salvar("tabelas", registro?.id ?? null, { nome: f.nome.trim(), diasSemana: [...f.dias].sort(), horaInicio: f.inicio, horaFim: f.fim, ativa: f.ativa, itens }));
    if (ok !== null) aoSalvar();
  };
  return (
    <Formulario titulo={registro ? `Editar ${registro.nome}` : "Nova tabela de preço"} aoSalvar={() => void salvar()} aoCancelar={aoFechar} ocupado={ocupado} erro={erro}>
      <TextField label="Nome" value={f.nome} maxLength={60} onChange={(e) => setF({ ...f, nome: e.target.value })} placeholder="Ex.: almoço executivo" autoFocus />
      <fieldset className="pdv-dias">
        <legend>Dias</legend>
        {DIAS.map((d, i) => (
          <label key={d} className={f.dias.includes(i) ? "ativo" : ""}>
            <input type="checkbox" checked={f.dias.includes(i)} onChange={(e) => setF({ ...f, dias: e.target.checked ? [...f.dias, i] : f.dias.filter((x) => x !== i) })} /> {d}
          </label>
        ))}
      </fieldset>
      <div className="pdv-linha-campos">
        <TextField label="Das" type="time" value={f.inicio} onChange={(e) => setF({ ...f, inicio: e.target.value })} />
        <TextField label="Até" type="time" value={f.fim} onChange={(e) => setF({ ...f, fim: e.target.value })} hint="Até antes de “das” atravessa a meia-noite" />
      </div>
      <fieldset className="pdv-tabela-precos">
        <legend>Preço nesta tabela (vazio = preço normal)</legend>
        {dados.produtos.length === 0 && <p className="pdv-muted">Cadastre produtos primeiro.</p>}
        {dados.produtos.filter((p) => p.ativo).map((p) => (
          <label key={p.id}>
            <span>{p.nome} <small className="pdv-muted">({reais(p.precoBase)})</small></span>
            <input inputMode="decimal" value={precos[p.id] ?? ""} placeholder="—" onChange={(e) => setPrecos({ ...precos, [p.id]: e.target.value })} aria-label={`Preço de ${p.nome} nesta tabela`} />
          </label>
        ))}
      </fieldset>
      <CampoAtivo ativo={f.ativa} aoMudar={(ativa) => setF({ ...f, ativa })} />
    </Formulario>
  );
}

type PontoCaixa = Dados["pontosCaixa"][number];
function PontosDeCaixa({ dados, podeEditar, aoSalvar }: Props<PontoCaixa>) {
  const { editando, novo, editar, fechar } = useEdicao<PontoCaixa>();
  const terminaisDo = (id: string) => dados.terminais.filter((t) => t.pontoCaixaId === id).map((t) => t.nome);
  return (
    <Lista titulo="Pontos de caixa" vazio={dados.pontosCaixa.length === 0} podeEditar={podeEditar} aoNovo={novo}
      formulario={editando && <FormPontoCaixa key={editando === "novo" ? "novo" : editando.id} registro={editando === "novo" ? null : editando} aoFechar={fechar} aoSalvar={() => { fechar(); aoSalvar(); }} />}>
      {dados.pontosCaixa.map((p) => {
        const terminais = terminaisDo(p.id);
        return <Linha key={p.id} titulo={p.nome} ativo={p.ativo} podeEditar={podeEditar} aoEditar={() => editar(p)}
          detalhe={terminais.length ? `terminais: ${terminais.join(", ")}` : "nenhum terminal ligado"} />;
      })}
    </Lista>
  );
}

function FormPontoCaixa({ registro, aoFechar, aoSalvar }: { registro: PontoCaixa | null; aoFechar: () => void; aoSalvar: () => void }) {
  const [f, setF] = useState({ nome: registro?.nome ?? "", ativo: registro?.ativo ?? true });
  const { ocupado, erro, setErro, rodar } = useAcao();
  const salvar = async () => {
    if (f.nome.trim().length < 2) return setErro("Informe o nome do ponto de caixa.");
    const ok = await rodar(() => pdv.salvar("pontos-caixa", registro?.id ?? null, { nome: f.nome.trim(), ativo: f.ativo }));
    if (ok !== null) aoSalvar();
  };
  return (
    <Formulario titulo={registro ? `Editar ${registro.nome}` : "Novo ponto de caixa"} aoSalvar={() => void salvar()} aoCancelar={aoFechar} ocupado={ocupado} erro={erro}>
      <TextField label="Nome" value={f.nome} maxLength={40} onChange={(e) => setF({ ...f, nome: e.target.value })} placeholder="Ex.: Caixa da entrada" autoFocus />
      <p className="pdv-muted">No modo de caixa fixo, cada ponto ativo recebe um fundo de troco na abertura do turno e tem a própria gaveta.</p>
      <CampoAtivo ativo={f.ativo} aoMudar={(ativo) => setF({ ...f, ativo })} />
    </Formulario>
  );
}

type Terminal = Dados["terminais"][number];
function Terminais({ dados, podeEditar, aoSalvar }: Props<Terminal>) {
  const { editando, novo, editar, fechar } = useEdicao<Terminal>();
  const nomeDoPonto = (id: string | null) => dados.pontosCaixa.find((p) => p.id === id)?.nome;
  return (
    <Lista titulo="Terminais" vazio={dados.terminais.length === 0} podeEditar={podeEditar} aoNovo={novo}
      formulario={editando && <FormTerminal key={editando === "novo" ? "novo" : editando.id} registro={editando === "novo" ? null : editando} pontos={dados.pontosCaixa} aoFechar={fechar} aoSalvar={() => { fechar(); aoSalvar(); }} />}>
      {dados.terminais.map((t) => <Linha key={t.id} titulo={t.nome} ativo={t.ativo} podeEditar={podeEditar} aoEditar={() => editar(t)}
        detalhe={`${t.tipo === "CAIXA" ? "Caixa" : "Garçom"} · ${t.modo === "COMPARTILHADO" ? `compartilhado (${t.janelaSegundos} s)` : "pessoal"} · ${nomeDoPonto(t.pontoCaixaId) ?? "sem ponto de caixa"}`} />)}
    </Lista>
  );
}

function FormTerminal({ registro, pontos, aoFechar, aoSalvar }: { registro: Terminal | null; pontos: PontoCaixa[]; aoFechar: () => void; aoSalvar: () => void }) {
  const ativos = pontos.filter((p) => p.ativo || p.id === registro?.pontoCaixaId);
  const [f, setF] = useState({
    nome: registro?.nome ?? "", tipo: registro?.tipo ?? "CAIXA", ativo: registro?.ativo ?? true,
    modo: registro?.modo ?? "PESSOAL", janela: String(registro?.janelaSegundos ?? 90),
    ponto: registro?.pontoCaixaId ?? (ativos.length === 1 ? ativos[0].id : ""),
  });
  const { ocupado, erro, setErro, rodar } = useAcao();
  const salvar = async () => {
    const janelaSegundos = Number(f.janela);
    if (!Number.isInteger(janelaSegundos) || janelaSegundos < 30 || janelaSegundos > 900) return setErro("A janela vai de 30 a 900 segundos.");
    if (!f.ponto) return setErro("Escolha o ponto de caixa onde o dinheiro recebido neste terminal entra.");
    const ok = await rodar(() => pdv.salvar("terminais", registro?.id ?? null, { nome: f.nome.trim(), tipo: f.tipo, ativo: f.ativo, modo: f.modo, janelaSegundos, pontoCaixaId: f.ponto }));
    if (ok !== null) aoSalvar();
  };
  return (
    <Formulario titulo={registro ? `Editar ${registro.nome}` : "Novo terminal"} aoSalvar={() => void salvar()} aoCancelar={aoFechar} ocupado={ocupado} erro={erro}>
      <TextField label="Nome" value={f.nome} maxLength={40} onChange={(e) => setF({ ...f, nome: e.target.value })} placeholder="Ex.: Caixa 1" autoFocus />
      <fieldset className="pdv-segmentos">
        <legend>Tipo</legend>
        <label className={f.tipo === "CAIXA" ? "ativo" : ""}><input type="radio" name="pdv-term-tipo" checked={f.tipo === "CAIXA"} onChange={() => setF({ ...f, tipo: "CAIXA" })} /> Caixa</label>
        <label className={f.tipo === "GARCOM" ? "ativo" : ""}><input type="radio" name="pdv-term-tipo" checked={f.tipo === "GARCOM"} onChange={() => setF({ ...f, tipo: "GARCOM" })} /> Garçom</label>
      </fieldset>
      <fieldset className="pdv-segmentos">
        <legend>Quem lança no aparelho</legend>
        <label className={f.modo === "PESSOAL" ? "ativo" : ""}><input type="radio" name="pdv-term-modo" checked={f.modo === "PESSOAL"} onChange={() => setF({ ...f, modo: "PESSOAL" })} /> Pessoal</label>
        <label className={f.modo === "COMPARTILHADO" ? "ativo" : ""}><input type="radio" name="pdv-term-modo" checked={f.modo === "COMPARTILHADO"} onChange={() => setF({ ...f, modo: "COMPARTILHADO" })} /> Compartilhado</label>
      </fieldset>
      <p className="pdv-muted">
        {f.modo === "PESSOAL"
          ? "Celular de um atendente: a pessoa digita nome e senha uma vez e fica até tocar em “sair” ou o turno fechar."
          : "PC do salão ou do caixa: cada pessoa toca no nome e digita a senha; vale pela janela abaixo, renovada a cada ação."}
      </p>
      <label className="pdv-campo">
        <span>Ponto de caixa</span>
        <select value={f.ponto} onChange={(e) => setF({ ...f, ponto: e.target.value })}>
          <option value="" disabled>{ativos.length ? "Escolha" : "Nenhum ponto de caixa ativo: cadastre na aba Pontos de caixa"}</option>
          {ativos.map((p) => <option key={p.id} value={p.id}>{p.nome}{p.ativo ? "" : " (inativo)"}</option>)}
        </select>
        <small className="pdv-muted">No caixa fixo, o dinheiro recebido aqui entra na gaveta deste ponto.</small>
      </label>
      {f.modo === "COMPARTILHADO" && (
        <TextField label="Janela da identificação (segundos)" inputMode="numeric" value={f.janela} maxLength={3}
          onChange={(e) => setF({ ...f, janela: e.target.value.replace(/\D/g, "") })} hint="De 30 a 900. Recomendado: 90." />
      )}
      <CampoAtivo ativo={f.ativo} aoMudar={(ativo) => setF({ ...f, ativo })} />
    </Formulario>
  );
}

const OPCOES_DE_FICHA: Array<{ valor: FichaNaMesa; texto: string }> = [
  { valor: "NAO", texto: "Não usar na mesa" },
  { valor: "IDENTIFICA", texto: "A mesa paga: a ficha só identifica quem pediu" },
  { valor: "CONTA_PROPRIA", texto: "Cada ficha paga a sua conta, sentada na mesa" },
];

const OPCOES_QUEM_ABRE: Array<{ valor: QuemAbreOTurno; titulo: string; texto: string }> = [
  { valor: "GESTOR", titulo: "Só o gestor", texto: "O turno só abre com a senha de quem administra o PDV. É como funciona hoje." },
  { valor: "ATENDENTE", titulo: "O atendente abre sozinho", texto: "Quem tem a permissão de abrir o caixa abre o turno e informa o fundo de troco, sem chamar o gestor." },
  { valor: "ATENDENTE_CONFIRMA", titulo: "O atendente abre e o gestor confirma depois", texto: "O turno abre provisório e fica sinalizado (aviso e registro) até outra pessoa que confere caixa confirmar o fundo de troco. Nada trava: quem abriu pode vender e fechar, e a confirmação pode vir depois, até com o turno fechado." },
];

const OPCOES_QUEM_FECHA: Array<{ valor: QuemFechaOCaixa; titulo: string; texto: string }> = [
  { valor: "SEPARADO", titulo: "Separado", texto: "Só quem confere caixa encerra as vendas, e outra pessoa confere." },
  { valor: "ABRIU_FECHA", titulo: "Quem abriu fecha", texto: "Quem abriu o turno também encerra as vendas; outra pessoa confere o caixa." },
  { valor: "ABRIU_FECHA_E_CONFERE", titulo: "Quem abriu fecha e confere", texto: "A mesma pessoa encerra, entrega e confere o próprio caixa. A contagem continua às cegas e o fechamento fica marcado." },
];
const OPCOES_SENHA_NA_SANGRIA: Array<{ valor: SenhaNaSangria; texto: string }> = [
  { valor: "NUNCA", texto: "Sem senha de responsável" },
  { valor: "ACIMA_DO_VALOR", texto: "Pede a senha acima de um valor" },
  { valor: "SEMPRE", texto: "Sempre pede a senha de um responsável" },
];

function Configuracao({ dados, podeEditar, aoSalvar }: Props<never>) {
  const atual = dados.configuracao ?? { taxaServicoPercentual: "10.00", descontoMaximoSemSupervisor: "0.00", vendaPorPesoAtiva: false, modoCaixa: "FIXO" as const };
  const m = { ...MODOS_PADRAO, ...dados.configuracao };
  const [f, setF] = useState({
    taxa: atual.taxaServicoPercentual.replace(".", ","), desconto: atual.descontoMaximoSemSupervisor.replace(".", ","), peso: atual.vendaPorPesoAtiva, modoCaixa: atual.modoCaixa,
    quemAbre: dados.configuracao?.quemAbreOTurno ?? ("GESTOR" as QuemAbreOTurno), mesas: m.usaMesas, comandas: m.usaComandas, balcao: m.usaBalcao, de: String(m.comandaDe), ate: String(m.comandaAte), ficha: m.fichaNaMesa ?? "NAO",
    quemFecha: dados.configuracao?.quemFechaOCaixa ?? ("ABRIU_FECHA" as QuemFechaOCaixa), sangria: dados.configuracao?.sangriaAtiva ?? true,
    senhaSangria: dados.configuracao?.senhaNaSangria ?? ("NUNCA" as SenhaNaSangria), semSenhaAte: (dados.configuracao?.sangriaSemSenhaAte ?? "0.00").replace(".", ","),
  });
  const [salvo, setSalvo] = useState(false);
  const { ocupado, erro, setErro, rodar } = useAcao();
  async function salvar(e: FormEvent) {
    e.preventDefault();
    setSalvo(false);
    const taxa = valorParaEnvio(f.taxa);
    const desconto = valorParaEnvio(f.desconto);
    if (!taxa || Number(taxa) > 100) return setErro("Taxa de serviço: de 0 a 100%.");
    if (!desconto) return setErro("Desconto sem supervisor inválido.");
    if (!f.mesas && !f.comandas && !f.balcao) return setErro("Deixe ligado pelo menos um: mesa, comanda ou balcão.");
    const de = Number(f.de), ate = Number(f.ate);
    if (f.ficha === "IDENTIFICA" && !f.mesas) return setErro("A ficha na mesa precisa de Mesas ligado.");
    if (f.ficha === "CONTA_PROPRIA" && !(f.mesas && f.comandas)) return setErro("Cada ficha pagar a sua conta na mesa precisa de Mesas e Comandas ligadas.");
    if ((f.comandas || f.ficha === "IDENTIFICA") && !(de >= 1 && ate >= de)) return setErro("Informe a numeração das comandas: da primeira até a última.");
    const semSenhaAte = valorParaEnvio(f.semSenhaAte);
    if (f.sangria && f.senhaSangria === "ACIMA_DO_VALOR" && !semSenhaAte) return setErro("Informe o valor até o qual a sangria sai sem senha.");
    const ok = await rodar(() => pdv.salvarConfiguracao({
      quemFechaOCaixa: f.quemFecha, sangriaAtiva: f.sangria, senhaNaSangria: f.senhaSangria, ...(semSenhaAte ? { sangriaSemSenhaAte: semSenhaAte } : {}),
      taxaServicoPercentual: taxa, descontoMaximoSemSupervisor: desconto, vendaPorPesoAtiva: f.peso, modoCaixa: f.modoCaixa, quemAbreOTurno: f.quemAbre,
      usaMesas: f.mesas, usaComandas: f.comandas, usaBalcao: f.balcao, ...(f.comandas || f.ficha === "IDENTIFICA" ? { comandaDe: de, comandaAte: ate } : {}), fichaNaMesa: f.ficha,
    }));
    if (ok !== null) { setSalvo(true); aoSalvar(); }
  }
  return (
    <form className="pdv-cartao pdv-form pdv-cad" onSubmit={salvar}>
      <h2>Configuração</h2>
      {!dados.configuracao && <Alert tone="info">Ainda sem configuração salva: valem os valores padrão abaixo.</Alert>}
      {!podeEditar && <Alert tone="warning">Só quem tem a permissão de administrar os cadastros do PDV muda a configuração.</Alert>}
      <div className="pdv-linha-campos">
        <TextField label="Taxa de serviço (%)" inputMode="decimal" value={f.taxa} onChange={(e) => setF({ ...f, taxa: e.target.value })} disabled={!podeEditar} hint="Opcional para o cliente; vale para as contas abertas depois" />
        <TextField label="Desconto sem supervisor até (R$)" inputMode="decimal" value={f.desconto} onChange={(e) => setF({ ...f, desconto: e.target.value })} disabled={!podeEditar} hint="0,00: todo desconto pede a senha do supervisor" />
      </div>
      <label className="pdv-campo pdv-campo-linha"><Switch checked={f.peso} onChange={(peso) => setF({ ...f, peso })} disabled={!podeEditar} label="Venda por quilo" /> <span>Venda por quilo ligada</span></label>
      <fieldset className="pdv-modos" disabled={!podeEditar}>
        <legend>O que a casa usa para abrir conta</legend>
        <label className="pdv-campo pdv-campo-linha"><Switch checked={f.mesas} onChange={(mesas) => setF({ ...f, mesas })} disabled={!podeEditar} label="Mesas" /> <span>Mesas: a conta é pelo número da mesa</span></label>
        <label className="pdv-campo pdv-campo-linha"><Switch checked={f.comandas} onChange={(comandas) => setF({ ...f, comandas })} disabled={!podeEditar} label="Comandas numeradas" /> <span>Comandas: a conta é pelo número do cartão que o cliente carrega</span></label>
        <label className="pdv-campo pdv-campo-linha"><Switch checked={f.balcao} onChange={(balcao) => setF({ ...f, balcao })} disabled={!podeEditar} label="Balcão" /> <span>Balcão: venda sem número</span></label>
        <p className="pdv-muted">Desligar uma opção não fecha o que está aberto: só impede abrir contas novas por ela.</p>
      </fieldset>
      <fieldset className="pdv-modos" disabled={!podeEditar}>
        <legend>Ficha ou cartão do cliente na mesa</legend>
        {OPCOES_DE_FICHA.map((o) => (
          <label key={o.valor} className="pdv-campo pdv-campo-linha">
            <input type="radio" name="pdv-ficha-na-mesa" checked={f.ficha === o.valor} onChange={() => setF({ ...f, ficha: o.valor })} /> <span>{o.texto}</span>
          </label>
        ))}
        {(f.comandas || f.ficha === "IDENTIFICA") && (
          <div className="pdv-linha-campos">
            <TextField label="Primeira comanda" inputMode="numeric" maxLength={4} value={f.de} onChange={(e) => setF({ ...f, de: e.target.value.replace(/\D/g, "") })} />
            <TextField label="Última comanda" inputMode="numeric" maxLength={4} value={f.ate} onChange={(e) => setF({ ...f, ate: e.target.value.replace(/\D/g, "") })} />
          </div>
        )}
      </fieldset>
      <fieldset className="pdv-segmentos" disabled={!podeEditar}>
        <legend>Caixa</legend>
        <label className={f.modoCaixa === "FIXO" ? "ativo" : ""}><input type="radio" name="pdv-modo-caixa" checked={f.modoCaixa === "FIXO"} onChange={() => setF({ ...f, modoCaixa: "FIXO" })} /> Fixo por ponto</label>
        <label className={f.modoCaixa === "POR_PESSOA" ? "ativo" : ""}><input type="radio" name="pdv-modo-caixa" checked={f.modoCaixa === "POR_PESSOA"} onChange={() => setF({ ...f, modoCaixa: "POR_PESSOA" })} /> Por pessoa</label>
      </fieldset>
      <fieldset className="pdv-modos" disabled={!podeEditar}>
        <legend>Quem pode abrir o turno</legend>
        {OPCOES_QUEM_ABRE.map((o) => (
          <label key={o.valor} className="pdv-campo pdv-campo-linha">
            <input type="radio" name="pdv-quem-abre" checked={f.quemAbre === o.valor} onChange={() => setF({ ...f, quemAbre: o.valor })} /> <span><strong>{o.titulo}.</strong> {o.texto}</span>
          </label>
        ))}
        <p className="pdv-muted">Vale para a permissão, não para o cargo: quem não tem a permissão de abrir o caixa nunca abre. Quem abriu não confirma o próprio turno, e cada abertura fica registrada com quem abriu, a regra da loja e quem confirmou.</p>
      </fieldset>
      <fieldset className="pdv-modos" disabled={!podeEditar}>
        <legend>Quem fecha e confere o caixa</legend>
        {OPCOES_QUEM_FECHA.map((o) => (
          <label key={o.valor} className="pdv-campo pdv-campo-linha">
            <input type="radio" name="pdv-quem-fecha" checked={f.quemFecha === o.valor} onChange={() => setF({ ...f, quemFecha: o.valor })} /> <span><strong>{o.titulo}.</strong> {o.texto}</span>
          </label>
        ))}
      </fieldset>
      <fieldset className="pdv-modos" disabled={!podeEditar}>
        <legend>Sangria</legend>
        <label className="pdv-campo pdv-campo-linha"><Switch checked={f.sangria} onChange={(sangria) => setF({ ...f, sangria })} disabled={!podeEditar} label="Sangria" /> <span>Sangria ligada</span></label>
        {f.sangria && OPCOES_SENHA_NA_SANGRIA.map((o) => (
          <label key={o.valor} className="pdv-campo pdv-campo-linha">
            <input type="radio" name="pdv-senha-sangria" checked={f.senhaSangria === o.valor} onChange={() => setF({ ...f, senhaSangria: o.valor })} /> <span>{o.texto}</span>
          </label>
        ))}
        {f.sangria && f.senhaSangria === "ACIMA_DO_VALOR" && (
          <TextField label="Sem senha até (R$)" inputMode="decimal" value={f.semSenhaAte} onChange={(e) => setF({ ...f, semSenhaAte: e.target.value })} disabled={!podeEditar} hint="Vale para cada sangria, não para a soma do turno" />
        )}
        <p className="pdv-muted">O motivo é sempre obrigatório, e toda sangria fica registrada.</p>
      </fieldset>
      <p className="pdv-muted">
        {f.modoCaixa === "FIXO"
          ? "Cada ponto de caixa tem uma gaveta: o fundo de troco é informado na abertura do turno e todo recebimento do terminal entra nela."
          : "Cada pessoa abre o próprio caixa (com o próprio fundo) e responde pelo que recebe; a entrega é às cegas e outra pessoa confere."}
        {" "}Só muda com todos os turnos fechados.
      </p>
      {erro && <Alert tone="error">{erro}</Alert>}
      {salvo && <Alert tone="success">Configuração salva.</Alert>}
      {podeEditar && <Button type="submit" disabled={ocupado}>Salvar</Button>}
    </form>
  );
}
