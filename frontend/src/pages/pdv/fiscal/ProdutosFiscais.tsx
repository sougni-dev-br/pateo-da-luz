import { CheckCircle2, Pencil } from "lucide-react";
import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";

import { pdvFiscal, type CamposFiscais, type CamposParaEnvio, type Crt, type ProdutoFiscal } from "../../../api/pdvFiscal";
import { Alert, Button, EmptyState, Select, TextField } from "../../../design-system";
import { useAcao } from "../useAcao";

export const ORIGENS = [
  "0 · Nacional",
  "1 · Estrangeira, importação direta",
  "2 · Estrangeira, comprada no mercado interno",
  "3 · Nacional, importado entre 40% e 70%",
  "4 · Nacional, processo produtivo básico",
  "5 · Nacional, importado até 40%",
  "6 · Estrangeira direta, sem similar nacional",
  "7 · Estrangeira mercado interno, sem similar",
  "8 · Nacional, importado acima de 70%",
];

type Situacao = "todos" | "incompletos" | "completos";
type Texto = Record<keyof CamposFiscais, string>;
const CAMPOS: Array<keyof CamposFiscais> = ["ncm", "cest", "cfop", "origem", "cstIcms", "csosn", "cClassTrib", "cstIbsCbs"];
const vazio = (): Texto => Object.fromEntries(CAMPOS.map((c) => [c, ""])) as Texto;
const doProduto = (p: CamposFiscais): Texto => Object.fromEntries(CAMPOS.map((c) => [c, p[c] === null ? "" : String(p[c])])) as Texto;

/**
 * Edição de um produto manda todos os campos (vazio apaga). Em lote, só os preenchidos: o vazio deixa como está.
 */
export function paraEnvio(campos: Texto, lote: boolean): CamposParaEnvio {
  const saida: CamposParaEnvio = {};
  for (const c of CAMPOS) {
    const v = campos[c].trim();
    if (lote && v === "") continue;
    saida[c] = c === "origem" ? (v === "" ? null : Number(v)) : v;
  }
  return saida;
}

type Props = { crt: Crt | null; podeEditar: boolean; aoSalvar: () => void };

export function ProdutosFiscais({ crt, podeEditar, aoSalvar }: Props) {
  const [situacao, setSituacao] = useState<Situacao>("incompletos");
  const [busca, setBusca] = useState("");
  const [lista, setLista] = useState<ProdutoFiscal[] | null>(null);
  const [editando, setEditando] = useState<ProdutoFiscal | null>(null);
  const [marcados, setMarcados] = useState<string[]>([]);
  const [aviso, setAviso] = useState<string | null>(null);
  const { erro, rodar } = useAcao();

  const carregar = useCallback(() => rodar(async () => setLista(await pdvFiscal.produtos(situacao))), [rodar, situacao]);
  useEffect(() => { void carregar(); setMarcados([]); }, [carregar]);

  const visiveis = useMemo(() => {
    const termo = busca.trim().toLowerCase();
    return (lista ?? []).filter((p) => !termo || `${p.nome} ${p.codigo} ${p.categoria} ${p.ncm ?? ""}`.toLowerCase().includes(termo));
  }, [lista, busca]);
  const depoisDeSalvar = (mensagem: string) => { setAviso(mensagem); setEditando(null); setMarcados([]); void carregar(); aoSalvar(); };

  return (
    <section className="pdv-cad" aria-labelledby="fiscal-produtos">
      <div className="pdv-cad-topo"><h2 id="fiscal-produtos">Cadastro fiscal dos produtos</h2></div>
      <p className="pdv-muted">
        {crt ? `Regime do emitente: ${crt === "NORMAL" ? "normal (pede CST do ICMS, cClassTrib e CST do IBS/CBS)" : "Simples/MEI (pede CSOSN)"}.` : "Cadastre o emitente: o que cada produto precisa depende do regime."}
        {" "}Confira NCM, CFOP e a tributação com o contador.
      </p>
      <div className="pdv-linha-campos">
        <Select label="Mostrar" value={situacao} onChange={(e) => setSituacao(e.target.value as Situacao)}
          options={[{ value: "incompletos", label: "Incompletos" }, { value: "completos", label: "Completos" }, { value: "todos", label: "Todos" }]} />
        <TextField label="Buscar" value={busca} placeholder="Nome, código, categoria ou NCM" onChange={(e) => { setBusca(e.target.value); setMarcados([]); }}
          hint={marcados.length ? "Mudar a busca desmarca tudo: o lote vale só para o que está à vista." : undefined} />
      </div>
      {erro && <Alert tone="error">{erro}</Alert>}
      {aviso && <Alert tone="success">{aviso}</Alert>}
      {podeEditar && marcados.length > 0 && (
        <FormFiscal key={`lote-${marcados.join()}`} titulo={`Aplicar a ${marcados.length} produto(s) marcado(s)`} inicial={vazio()} lote
          aoCancelar={() => setMarcados([])}
          aoEnviar={async (campos) => { const r = await pdvFiscal.aplicarEmLote(marcados, campos); depoisDeSalvar(`Aplicado a ${r.aplicados} produto(s).`); }} />
      )}
      {editando && (
        <FormFiscal key={editando.id} titulo={`${editando.nome} (${editando.codigo})`} inicial={doProduto(editando)} lote={false}
          aoCancelar={() => setEditando(null)}
          aoEnviar={async (campos) => { await pdvFiscal.salvarProduto(editando.id, campos); depoisDeSalvar(`${editando.nome}: cadastro fiscal salvo.`); }} />
      )}
      {lista === null && !erro && <p className="pdv-muted">Carregando…</p>}
      {lista && visiveis.length === 0 && (
        <EmptyState title={situacao === "incompletos" && !busca ? "Nenhum produto incompleto" : "Nenhum produto encontrado"}
          description={situacao === "incompletos" && !busca ? "Todos os produtos têm o cadastro fiscal completo para o regime atual." : "Mude o filtro ou a busca."} />
      )}
      {visiveis.length > 0 && (
        <ul className="pdv-cad-lista pdv-fiscal-produtos">
          {visiveis.map((p) => (
            <li key={p.id} className={p.ativo ? "" : "pdv-inativo"}>
              {podeEditar && (
                <input type="checkbox" aria-label={`Marcar ${p.nome}`} checked={marcados.includes(p.id)}
                  onChange={(e) => setMarcados((m) => (e.target.checked ? [...m, p.id] : m.filter((x) => x !== p.id)))} />
              )}
              <div>
                <strong>{p.nome}</strong>
                <small>{p.codigo} · {p.categoria}{p.ncm ? ` · NCM ${p.ncm}` : ""}{p.cfop ? ` · CFOP ${p.cfop}` : ""}{p.ativo ? "" : " · inativo"}</small>
                {p.completo
                  ? <small className="pdv-fiscal-ok"><CheckCircle2 size={13} aria-hidden /> Completo{p.semTributoAproximado ? " · NCM sem tributo aproximado na tabela" : ""}</small>
                  : <small className="pdv-fiscal-falta">Falta: {p.pendencias.join(", ")}</small>}
              </div>
              {podeEditar && <button type="button" className="pdv-icone" aria-label={`Editar cadastro fiscal de ${p.nome}`} onClick={() => setEditando(p)}><Pencil size={15} aria-hidden /></button>}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

type FormProps = { titulo: string; inicial: Texto; lote: boolean; aoCancelar: () => void; aoEnviar: (campos: CamposParaEnvio) => Promise<void> };

function FormFiscal({ titulo, inicial, lote, aoCancelar, aoEnviar }: FormProps) {
  const [f, setF] = useState<Texto>(inicial);
  const { ocupado, erro, setErro, rodar } = useAcao();
  const campo = (nome: keyof CamposFiscais) => ({ value: f[nome], onChange: (e: { target: { value: string } }) => setF({ ...f, [nome]: e.target.value }) });

  async function enviar(e: FormEvent) {
    e.preventDefault();
    const campos = paraEnvio(f, lote);
    if (lote && Object.keys(campos).length === 0) return setErro("Preencha ao menos um campo para aplicar.");
    await rodar(() => aoEnviar(campos));
  }

  return (
    <form className="pdv-cartao pdv-form" onSubmit={(e) => void enviar(e)} aria-label={titulo}>
      <h3>{titulo}</h3>
      {lote && <p className="pdv-muted">Só os campos preenchidos mudam; os vazios ficam como estão em cada produto.</p>}
      <div className="pdv-linha-campos">
        <TextField label="NCM" inputMode="numeric" maxLength={10} placeholder="8 dígitos" {...campo("ncm")} />
        <TextField label="CEST" inputMode="numeric" maxLength={9} placeholder="7 dígitos, se houver ST" {...campo("cest")} />
        <TextField label="CFOP" inputMode="numeric" maxLength={4} placeholder="Ex.: 5102" {...campo("cfop")} />
      </div>
      <Select label="Origem da mercadoria" {...campo("origem")}
        options={[{ value: "", label: lote ? "Não mudar" : "Não informada" }, ...ORIGENS.map((rotulo, i) => ({ value: String(i), label: rotulo }))]} />
      <div className="pdv-linha-campos">
        <TextField label="CSOSN (Simples)" inputMode="numeric" maxLength={3} {...campo("csosn")} />
        <TextField label="CST do ICMS (regime normal)" inputMode="numeric" maxLength={2} {...campo("cstIcms")} />
      </div>
      <div className="pdv-linha-campos">
        <TextField label="cClassTrib (IBS/CBS)" inputMode="numeric" maxLength={6} {...campo("cClassTrib")} />
        <TextField label="CST do IBS/CBS" inputMode="numeric" maxLength={3} {...campo("cstIbsCbs")} />
      </div>
      {erro && <Alert tone="error">{erro}</Alert>}
      <div className="pdv-acoes">
        <Button type="button" variant="secondary" onClick={aoCancelar}>Cancelar</Button>
        <Button type="submit" disabled={ocupado}>{ocupado ? "Salvando…" : lote ? "Aplicar" : "Salvar"}</Button>
      </div>
    </form>
  );
}
