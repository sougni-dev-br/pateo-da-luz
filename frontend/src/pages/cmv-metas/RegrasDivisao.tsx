import { Pencil, Trash2 } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  type CadastroDivisoesCmv, type CotasDivisao, type NivelRegraDivisao, type ProdutoDivisaoCmv, type RegraDivisaoCmv,
  getDivisoesCmv, removerRegraDivisaoCmv, salvarRegraDivisaoCmv,
} from "../../api/client";
import { Alert, Button, IconButton, Money, TextField } from "../../design-system";
import { useSession } from "../../context/SessionContext";
import { DIVISOES, NOME_NIVEL, agruparSemDivisao, alcanceDaRegra, cotasZeradas, nomeLegivel, somaDasCotas } from "./divisoes";

type Alvo = { nivel: NivelRegraDivisao; referenciaId: string; nome: string };
type Edicao = Alvo & { cotas: Record<string, string> };

const mensagem = (e: unknown, padrao: string) => (e instanceof Error ? e.message : padrao);
const paraTexto = (c: CotasDivisao): Record<string, string> => Object.fromEntries(DIVISOES.map((d) => [d.id, c[d.id] ? String(c[d.id]).replace(".", ",") : ""]));
const paraNumeros = (t: Record<string, string>): CotasDivisao => {
  const c = cotasZeradas();
  for (const d of DIVISOES) c[d.id] = Number((t[d.id] || "0").replace(",", ".")) || 0;
  return c;
};

/** O rateio como uma barra dividida nas cores das divisões; a legenda escreve os números (cor nunca sozinha). */
export function BarraDeCotas({ cotas }: { cotas: CotasDivisao }) {
  const partes = DIVISOES.filter((d) => cotas[d.id] > 0);
  const num = (v: number) => `${v.toLocaleString("pt-BR", { maximumFractionDigits: 2 })}%`;
  return (
    <span className="mt-cotas">
      <span className="mt-cotas-barra" aria-hidden>
        {partes.map((d) => <span key={d.id} className={`mt-cotas-parte mt-div--${d.id.toLowerCase()}`} style={{ flexGrow: cotas[d.id] }} />)}
      </span>
      <span className="mt-cotas-legenda">
        {partes.map((d) => <span key={d.id} className={`mt-cotas-item mt-div--${d.id.toLowerCase()}`}>{d.nome} <strong>{num(cotas[d.id])}</strong></span>)}
      </span>
    </span>
  );
}

// Da regra mais geral para a mais específica: é a ordem em que se lê o cadastro.
const ORDEM_DOS_NIVEIS: NivelRegraDivisao[] = ["CATEGORIA_DRE", "CATEGORIA", "SUBCATEGORIA", "PRODUTO"];
const TITULO_DO_NIVEL: Record<NivelRegraDivisao, string> = {
  CATEGORIA_DRE: "Por categoria do DRE", CATEGORIA: "Por categoria", SUBCATEGORIA: "Por subcategoria", PRODUTO: "Por produto",
};

function RegrasPorNivel({ regras, podeEditar, podeRemover, onEditar, onRemover }: {
  regras: RegraDivisaoCmv[]; podeEditar: boolean; podeRemover: boolean;
  onEditar: (r: RegraDivisaoCmv) => void; onRemover: (r: RegraDivisaoCmv) => void;
}) {
  return (
    <div className="mt-regras-niveis">
      {ORDEM_DOS_NIVEIS.map((nivel) => {
        const doNivel = regras.filter((r) => r.nivel === nivel).sort((a, b) => nomeLegivel(a.nome).localeCompare(nomeLegivel(b.nome), "pt-BR"));
        if (doNivel.length === 0) return null;
        return (
          <section key={nivel} className="mt-regras-nivel" aria-label={TITULO_DO_NIVEL[nivel]}>
            <h5>{TITULO_DO_NIVEL[nivel]} <span className="mt-sub">({doNivel.length})</span></h5>
            <ul className="mt-regras-lista">
              {doNivel.map((r) => (
                <li key={r.id} className="mt-regra">
                  <span className="mt-regra-nome">{nomeLegivel(r.nome)}</span>
                  <BarraDeCotas cotas={r.cotas} />
                  <span className="mt-regra-acoes">
                    {podeEditar && <IconButton size="sm" icon={<Pencil size={15} aria-hidden />} label={`Editar a regra de ${nomeLegivel(r.nome)}`} onClick={() => onEditar(r)} />}
                    {podeRemover && <IconButton size="sm" variant="danger" icon={<Trash2 size={15} aria-hidden />} label={`Remover a regra de ${nomeLegivel(r.nome)}`} onClick={() => onRemover(r)} />}
                  </span>
                </li>
              ))}
            </ul>
          </section>
        );
      })}
    </div>
  );
}

/** Editor dos percentuais de uma regra: cinco campos, atalho "tudo em uma divisão" e a soma, que precisa dar 100. */
function EditorDeRegra({ edicao, alcance, salvando, erro, onMudar, onSalvar, onCancelar }: {
  edicao: Edicao; alcance: number; salvando: boolean; erro: string | null;
  onMudar: (cotas: Record<string, string>) => void; onSalvar: () => void; onCancelar: () => void;
}) {
  const soma = somaDasCotas(paraNumeros(edicao.cotas));
  const erroRef = useRef<HTMLDivElement>(null);
  const tituloRef = useRef<HTMLHeadingElement>(null);
  useEffect(() => { if (erro) erroRef.current?.focus(); }, [erro]);
  // O editor abre no topo do bloco, e o clique pode ter vindo do fim de uma lista longa: leva a tela e o foco até ele.
  useEffect(() => {
    tituloRef.current?.scrollIntoView?.({ block: "start", behavior: "smooth" });
    tituloRef.current?.focus({ preventScroll: true });
  }, []);
  return (
    <div className="mt-cartao" role="group" aria-label={`Rateio de ${edicao.nome}`}>
      <h3 ref={tituloRef} tabIndex={-1}>{NOME_NIVEL[edicao.nivel]}: {nomeLegivel(edicao.nome)}</h3>
      <p className="mt-ajuda">
        Quanto do custo vai para cada divisão. Vale para {alcance === 1 ? "1 produto comprado" : `${alcance} produtos comprados`} no período da lista
        {edicao.nivel !== "PRODUTO" && " (e para os que entrarem depois nesta classificação), menos os que têm regra mais específica"}.
      </p>
      <div className="mt-atalhos" role="group" aria-label="Tudo em uma divisão">
        {DIVISOES.map((d) => (
          <button key={d.id} type="button" className={`mt-link mt-atalho mt-div--${d.id.toLowerCase()}`} onClick={() => onMudar({ ...paraTexto(cotasZeradas()), [d.id]: "100" })}>
            Tudo em {d.nome}
          </button>
        ))}
      </div>
      <div className="mt-form mt-form--cotas">
        {DIVISOES.map((d) => (
          <div key={d.id} className={`mt-cota mt-div--${d.id.toLowerCase()}`}>
            <TextField label={`${d.nome} (%)`} inputMode="decimal" placeholder="0" value={edicao.cotas[d.id] ?? ""}
              onChange={(e) => onMudar({ ...edicao.cotas, [d.id]: e.target.value })} />
          </div>
        ))}
      </div>
      <p className={soma === 100 ? "mt-ajuda" : "mt-ajuda mt-estouro"} aria-live="polite">
        Soma: {soma.toLocaleString("pt-BR")}%{soma !== 100 && " — precisa dar 100%."}
      </p>
      {erro && <div ref={erroRef} tabIndex={-1} role="alert" className="mt-erro-form"><Alert tone="error">{erro}</Alert></div>}
      <div className="mt-acoes">
        <Button onClick={onSalvar} disabled={salvando || soma !== 100}>{salvando ? "Salvando…" : "Salvar regra"}</Button>
        <Button variant="secondary" onClick={onCancelar} disabled={salvando}>Cancelar</Button>
      </div>
    </div>
  );
}

// Item sem divisão ainda não tem regra em nenhum nível: dar uma é criar (permissão "criar" do CMV Real).
function GrupoPendente({ grupo, podeCriar, onEditar }: { grupo: ReturnType<typeof agruparSemDivisao>[number]; podeCriar: boolean; onEditar: (a: Alvo) => void }) {
  const [aberto, setAberto] = useState(false);
  const titulo = [grupo.categoria?.nome ?? "Sem categoria", grupo.subcategoria?.nome].filter((n): n is string => Boolean(n)).map(nomeLegivel).join(" › ");
  return (
    <li className="mt-pend-grupo">
      <div className="mt-pend-cabeca">
        <button type="button" className="mt-link" aria-expanded={aberto} onClick={() => setAberto((v) => !v)}>
          {titulo} <span className="mt-sub">({grupo.produtos.length} {grupo.produtos.length === 1 ? "produto" : "produtos"})</span>
        </button>
        <span className="mt-pend-valor">
          <Money value={grupo.compras} />
          {grupo.emPedido > 0 && <span className="mt-sub"> + <Money value={grupo.emPedido} /> em pedido</span>}
        </span>
        {podeCriar && (
          <span className="mt-pend-acoes">
            {grupo.subcategoria && <Button size="sm" variant="secondary" onClick={() => onEditar({ nivel: "SUBCATEGORIA", referenciaId: grupo.subcategoria!.id, nome: grupo.subcategoria!.nome })}>Ratear a subcategoria</Button>}
            {grupo.categoria && <Button size="sm" variant="secondary" onClick={() => onEditar({ nivel: "CATEGORIA", referenciaId: grupo.categoria!.id, nome: grupo.categoria!.nome })}>Ratear a categoria</Button>}
            {grupo.categoriaDre && <Button size="sm" variant="secondary" onClick={() => onEditar({ nivel: "CATEGORIA_DRE", referenciaId: grupo.categoriaDre!.id, nome: grupo.categoriaDre!.nome })}>Ratear “{nomeLegivel(grupo.categoriaDre.nome)}”</Button>}
          </span>
        )}
      </div>
      {aberto && (
        <ul className="mt-pend-produtos">
          {grupo.produtos.map((p) => (
            <li key={p.productId}>
              <span>{p.nome}</span>
              <span className="mt-pend-valor">
                <Money value={p.compras} />
                {p.emPedido > 0 && <span className="mt-sub"> + <Money value={p.emPedido} /> em pedido</span>}
              </span>
              {podeCriar && <button type="button" className="mt-link" onClick={() => onEditar({ nivel: "PRODUTO", referenciaId: p.productId, nome: p.nome })}>Regra só deste produto</button>}
            </li>
          ))}
        </ul>
      )}
    </li>
  );
}

/**
 * Cadastro do rateio do custo entre as divisões. Vale a regra mais específica (produto > subcategoria >
 * categoria > categoria do DRE); produto sem nenhuma regra fica "sem divisão" e aparece aqui para ser resolvido.
 */
export function RegrasDivisao({ mes, onMudou }: { mes: string; onMudou: () => void }) {
  const { hasPermission } = useSession();
  const podeCriar = hasPermission("cmv-metas", "create");
  const podeEditar = hasPermission("cmv-metas", "edit");
  const podeRemover = hasPermission("cmv-metas", "delete");
  const [dados, setDados] = useState<CadastroDivisoesCmv | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [edicao, setEdicao] = useState<Edicao | null>(null);
  const [erroEdicao, setErroEdicao] = useState<string | null>(null);
  const [salvando, setSalvando] = useState(false);
  const [aviso, setAviso] = useState("");

  // Cada carga tem um número; resposta de carga antiga (mês trocado no meio) é descartada.
  const cargaAtual = useRef(0);
  const carregar = useCallback(async () => {
    const carga = ++cargaAtual.current;
    setErro(null);
    try {
      const resposta = await getDivisoesCmv(mes);
      if (carga === cargaAtual.current) setDados(resposta);
    } catch (e) {
      if (carga === cargaAtual.current) setErro(mensagem(e, "Não foi possível carregar as regras de rateio."));
    }
  }, [mes]);
  useEffect(() => { void carregar(); }, [carregar]);

  const grupos = useMemo(() => agruparSemDivisao(dados?.produtos ?? []), [dados]);
  const semDivisao = useMemo(() => (dados?.produtos ?? []).filter((p: ProdutoDivisaoCmv) => !p.regra), [dados]);
  const valorSemDivisao = semDivisao.reduce((a, p) => a + p.compras, 0);
  const pedidoSemDivisao = semDivisao.reduce((a, p) => a + p.emPedido, 0);

  function editar(alvo: Alvo) {
    const existente = dados?.regras.find((r) => r.nivel === alvo.nivel && r.referenciaId === alvo.referenciaId);
    setErroEdicao(null);
    setEdicao({ ...alvo, cotas: paraTexto(existente?.cotas ?? cotasZeradas()) });
  }

  async function salvar() {
    if (!edicao) return;
    setSalvando(true);
    setErroEdicao(null);
    try {
      await salvarRegraDivisaoCmv({ nivel: edicao.nivel, referenciaId: edicao.referenciaId, cotas: paraNumeros(edicao.cotas) });
      setEdicao(null);
      setAviso(`Regra de ${nomeLegivel(edicao.nome)} salva.`);
      await carregar();
      onMudou();
    } catch (e) {
      setErroEdicao(mensagem(e, "Não foi possível salvar a regra."));
    } finally {
      setSalvando(false);
    }
  }

  async function remover(id: string, nome: string) {
    if (!window.confirm(`Remover a regra de ${nomeLegivel(nome)}? Os produtos dela passam a seguir a regra mais geral que existir, ou ficam sem divisão.`)) return;
    setErro(null);
    try {
      await removerRegraDivisaoCmv(id);
      setAviso(`Regra de ${nomeLegivel(nome)} removida.`);
      await carregar();
      onMudou();
    } catch (e) {
      setErro(mensagem(e, "Não foi possível remover a regra."));
    }
  }

  if (erro && !dados) return <Alert tone="error">{erro}</Alert>;
  if (!dados) return <p className="mt-ajuda">Carregando…</p>;
  const desde = dados.desde.split("-").reverse().join("/");

  return (
    <div className="mt-regras">
      <p className="mt-ajuda">Vale a regra mais específica do produto: a dele, depois a da subcategoria, a da categoria e a da categoria do DRE.</p>
      {erro && <Alert tone="error">{erro}</Alert>}
      {aviso && <Alert tone="success" onClick={() => setAviso("")}>{aviso}</Alert>}

      {edicao && (
        <EditorDeRegra
          edicao={edicao}
          alcance={alcanceDaRegra(dados.produtos, edicao.nivel, edicao.referenciaId)}
          salvando={salvando}
          erro={erroEdicao}
          onMudar={(cotas) => setEdicao({ ...edicao, cotas })}
          onSalvar={() => void salvar()}
          onCancelar={() => setEdicao(null)}
        />
      )}

      <h4>
        Sem divisão <span className="mt-sub">({semDivisao.length} de {dados.produtos.length} produtos comprados desde {desde} ou em pedido · <Money value={valorSemDivisao} />{pedidoSemDivisao > 0 && <> + <Money value={pedidoSemDivisao} /> em pedido</>})</span>
      </h4>
      {grupos.length === 0
        ? <p className="mt-ajuda">Todo produto comprado desde {desde} já tem divisão.</p>
        : <ul className="mt-pend">{grupos.map((g) => <GrupoPendente key={g.chave} grupo={g} podeCriar={podeCriar} onEditar={editar} />)}</ul>}

      <h4>Regras cadastradas <span className="mt-sub">({dados.regras.length})</span></h4>
      {dados.regras.length === 0 ? <p className="mt-ajuda">Nenhuma regra ainda.</p> : (
        <RegrasPorNivel regras={dados.regras} podeEditar={podeEditar} podeRemover={podeRemover} onEditar={editar} onRemover={(r) => void remover(r.id, r.nome)} />
      )}
    </div>
  );
}
