import { Link2, Pencil, Plus } from "lucide-react";
import { useCallback, useEffect, useState } from "react";

import {
  ACOES_PDV, CHAVES_PDV, ROTULO_ACAO, ROTULO_CHAVE, novoClientId, pdv,
  type Acoes, type AlteracaoDaPessoa, type ChavePdv, type CodigoDeSenha, type ContaDoErp, type MapaDePermissoes, type PapelDoPdv, type PessoaDoPdv, type SituacaoDaSenha,
} from "../../api/pdv";
import { Alert, Button, EmptyState, TextField } from "../../design-system";
import { PedirMotivo, quando } from "./AparelhosEPessoas";
import { useAcao } from "./useAcao";

const SITUACAO_DA_SENHA: Record<SituacaoDaSenha, string> = {
  SEM_SENHA: "sem senha",
  ATIVA: "senha ativa",
  BLOQUEADA_POR_ERROS: "senha bloqueada por erros",
  BLOQUEADA_PELO_GESTOR: "senha bloqueada pelo gestor",
};
const ACOES_DE_SENHA = { liberar: "Liberar", bloquear: "Bloquear", zerar: "Zerar" } as const;
type AcaoDeSenha = keyof typeof ACOES_DE_SENHA;

const NADA: Acoes = { view: false, create: false, edit: false, delete: false, approve: false, admin: false };
const zerado = (a: Acoes) => ACOES_PDV.every((x) => !a[x]);

export function estadoDaPessoa(p: PessoaDoPdv): string {
  if (!p.ativo) return "desligada no PDV";
  if (p.ativoNoErp === false) return "desligada no ERP";
  return "ativa";
}

/** "ver, criar" / "tudo" / null quando não pode nem ver. */
export function resumoDasAcoes(a: Acoes | undefined): string | null {
  if (!a || zerado(a)) return null;
  if (a.admin) return "tudo";
  return ACOES_PDV.filter((x) => a[x]).map((x) => ROTULO_ACAO[x]).join(", ");
}

/** O que a pessoa pode, compacto: "Vender (ver, criar) · Turno do caixa (tudo)". */
export function resumoDoEfetivo(permissoes: MapaDePermissoes): string {
  const partes = CHAVES_PDV.flatMap((c) => {
    const r = resumoDasAcoes(permissoes[c]);
    return r ? [`${ROTULO_CHAVE[c]} (${r})`] : [];
  });
  return partes.length ? partes.join(" · ") : "nada no PDV";
}

function acoesDeSenha(p: PessoaDoPdv): AcaoDeSenha[] {
  if (p.senha === "SEM_SENHA") return [];
  if (p.senha === "ATIVA") return ["bloquear", "zerar"];
  return ["liberar", "zerar"];
}

type Pedido =
  | { tipo: "nova"; vinculo: boolean }
  | { tipo: "editar"; pessoa: PessoaDoPdv }
  | { tipo: "desligar" | "religar"; pessoa: PessoaDoPdv; clientId: string }
  | { tipo: "senha"; pessoa: PessoaDoPdv; acao: AcaoDeSenha }
  | { tipo: "codigo"; pessoa: PessoaDoPdv };

/** Código de cadastro de senha (A1 §8.4): para quem está ativo, ainda sem senha, e não é quem gera. */
const podeReceberCodigo = (p: PessoaDoPdv, souEu: boolean) => !souEu && p.ativoEfetivo && p.senha === "SEM_SENHA";

/**
 * Cadastros do PDV › Pessoas e papéis: quem usa o PDV, o papel de cada um e os ajustes individuais.
 * É aqui (e não nas permissões do ERP) que se decide o que cada pessoa faz dentro do PDV.
 */
export function PessoasEPapeis({ euId }: { euId: string | null }) {
  const [pessoas, setPessoas] = useState<PessoaDoPdv[] | null>(null);
  const [papeis, setPapeis] = useState<PapelDoPdv[]>([]);
  const [pedido, setPedido] = useState<Pedido | null>(null);
  const [codigo, setCodigo] = useState<CodigoDeSenha | null>(null);
  const { erro, rodar } = useAcao();

  const carregar = useCallback(() => rodar(async () => {
    const [lista, todosOsPapeis] = await Promise.all([pdv.pessoasDoPdv(), pdv.papeisDoPdv()]);
    setPessoas(lista);
    setPapeis(todosOsPapeis);
  }), [rodar]);
  useEffect(() => { void carregar(); }, [carregar]);

  const fechar = () => setPedido(null);
  const salvo = () => { setPedido(null); void carregar(); };

  return (
    <section className="pdv-cad">
      <div className="pdv-cad-topo">
        <h2>Pessoas e papéis</h2>
        <div className="pdv-acoes">
          <Button size="sm" variant="secondary" leadingIcon={<Link2 size={14} aria-hidden />} onClick={() => setPedido({ tipo: "nova", vinculo: true })}>Vincular conta do ERP</Button>
          <Button size="sm" leadingIcon={<Plus size={14} aria-hidden />} onClick={() => setPedido({ tipo: "nova", vinculo: false })}>Cadastrar pessoa</Button>
        </div>
      </div>
      <p className="pdv-muted">
        O que cada pessoa faz dentro do PDV vem do papel dela e dos ajustes individuais feitos aqui, não das permissões do ERP.
        Quem entra no PDV pelo login do ERP precisa estar vinculado a uma conta do ERP. Cada pessoa define a própria senha de 6 dígitos
        (no ERP, ou no aparelho com um código de cadastro de senha gerado aqui); ninguém, nem o gestor, vê a senha.
      </p>
      {erro && <Alert tone="error">{erro}</Alert>}
      {pedido?.tipo === "nova" && <FormNovaPessoa key={String(pedido.vinculo)} vinculo={pedido.vinculo} papeis={papeis} aoCancelar={fechar} aoSalvar={salvo} />}
      {pedido?.tipo === "editar" && <FormEditarPessoa key={pedido.pessoa.id} pessoa={pedido.pessoa} papeis={papeis} aoCancelar={fechar} aoSalvar={salvo} />}
      {(pedido?.tipo === "desligar" || pedido?.tipo === "religar") && (
        <PedirMotivo key={pedido.clientId} titulo={`${pedido.tipo === "desligar" ? "Desligar" : "Religar"} ${pedido.pessoa.nome} no PDV`} rotulo={pedido.tipo === "desligar" ? "Desligar" : "Religar"}
          aoCancelar={fechar}
          aoConfirmar={async (motivo) => {
            const acao = pedido.tipo === "desligar" ? pdv.desligarPessoa : pdv.religarPessoa;
            await acao(pedido.clientId, pedido.pessoa.id, motivo);
            await carregar();
            return true;
          }} />
      )}
      {pedido?.tipo === "senha" && (
        <PedirMotivo titulo={`${ACOES_DE_SENHA[pedido.acao]} a senha de ${pedido.pessoa.nome}`} rotulo={ACOES_DE_SENHA[pedido.acao]} aoCancelar={fechar}
          aoConfirmar={async (motivo) => { await pdv.gerirSenha(pedido.pessoa.id, pedido.acao, motivo); await carregar(); return true; }} />
      )}
      {pedido?.tipo === "codigo" && (
        <div className="pdv-cartao pdv-form" role="dialog" aria-label={`Código de cadastro de senha para ${pedido.pessoa.nome}`}>
          <h3>Código de cadastro de senha para {pedido.pessoa.nome}</h3>
          <p className="pdv-muted">
            Entregue o código só a {pedido.pessoa.nome}. No aparelho, ela toca no próprio nome, digita o código e escolhe a senha.
            Vale 10 minutos e uma vez só; gerar outro cancela este. Fica registrado que foi você quem gerou, e ela é avisada na primeira entrada.
          </p>
          <div className="pdv-acoes">
            <Button variant="secondary" onClick={fechar}>Cancelar</Button>
            <Button onClick={() => void rodar(async () => { setCodigo(await pdv.gerarCodigoSenha(pedido.pessoa.id)); setPedido(null); })}>Gerar código</Button>
          </div>
        </div>
      )}
      {codigo && (
        <div className="pdv-cartao pdv-form" role="status">
          <h3>Código para {codigo.pessoa}</h3>
          <p className="pdv-codigo-pareamento"><strong>{codigo.codigo}</strong></p>
          <p className="pdv-muted">Vale até {quando(codigo.expiraEm)}, uma vez só. Este código não aparece de novo.</p>
          <div className="pdv-acoes"><Button variant="secondary" onClick={() => { setCodigo(null); void carregar(); }}>Fechar</Button></div>
        </div>
      )}
      {!pessoas && !erro && <p className="pdv-muted">Carregando…</p>}
      {pessoas && pessoas.length === 0 && <EmptyState title="Nenhuma pessoa no PDV" description="Cadastre uma pessoa só do PDV ou vincule uma conta do ERP." />}
      {pessoas && pessoas.length > 0 && (
        <ul className="pdv-cad-lista">
          {pessoas.map((p) => <LinhaDaPessoa key={p.id} pessoa={p} souEu={p.id === euId} aoPedir={setPedido} />)}
        </ul>
      )}
    </section>
  );
}

function LinhaDaPessoa({ pessoa: p, souEu, aoPedir }: { pessoa: PessoaDoPdv; souEu: boolean; aoPedir: (pedido: Pedido) => void }) {
  const comAjuste = CHAVES_PDV.filter((c) => p.ajustes[c]);
  return (
    <li className={p.ativoEfetivo ? "" : "pdv-inativo"}>
      <div>
        <strong>{p.nome}{souEu ? " (você)" : ""}</strong>
        <small>
          {p.papel ? `Papel: ${p.papel.nome}` : "Sem papel"}
          {" · "}{p.contaDoErp ? `Conta do ERP: ${p.contaDoErp.nome ?? "sem nome"}` : "só do PDV"}
          {" · "}{estadoDaPessoa(p)}{!p.ativo && p.motivoDesativacao ? ` (${p.motivoDesativacao})` : ""}
          {" · "}{SITUACAO_DA_SENHA[p.senha]}{p.senhaDefinidaEm ? ` em ${quando(p.senhaDefinidaEm)}` : ""}
        </small>
        <small>Pode: {resumoDoEfetivo(p.permissoes)}</small>
        {p.senhaPorCodigo && <small className="pdv-alerta-texto">Senha definida por código em {quando(p.senhaPorCodigo.em)}; vale até a pessoa trocar.</small>}
        {comAjuste.length > 0 && <small>Ajuste individual em: {comAjuste.map((c) => ROTULO_CHAVE[c]).join(", ")}</small>}
        {p.ativo && p.ativoNoErp === false && <small>Para voltar ao PDV, religue a conta no ERP.</small>}
      </div>
      <div className="pdv-acoes">
        {souEu
          ? <small>Ninguém altera o próprio cadastro no PDV.</small>
          : <>
            <Button size="sm" variant="secondary" leadingIcon={<Pencil size={14} aria-hidden />} aria-label={`Editar ${p.nome}`} onClick={() => aoPedir({ tipo: "editar", pessoa: p })}>Editar</Button>
            {p.ativo
              ? <Button size="sm" variant="secondary" onClick={() => aoPedir({ tipo: "desligar", pessoa: p, clientId: novoClientId() })}>Desligar</Button>
              : <Button size="sm" variant="secondary" onClick={() => aoPedir({ tipo: "religar", pessoa: p, clientId: novoClientId() })}>Religar</Button>}
          </>}
        {podeReceberCodigo(p, souEu) && (
          <Button size="sm" variant="secondary" aria-label={`Gerar código de cadastro de senha para ${p.nome}`} onClick={() => aoPedir({ tipo: "codigo", pessoa: p })}>
            Código de senha
          </Button>
        )}
        {acoesDeSenha(p).map((a) => (
          <Button key={a} size="sm" variant="secondary" aria-label={`${ACOES_DE_SENHA[a]} a senha de ${p.nome}`} onClick={() => aoPedir({ tipo: "senha", pessoa: p, acao: a })}>
            {ACOES_DE_SENHA[a]} senha
          </Button>
        ))}
      </div>
    </li>
  );
}

function EscolhaDoPapel({ papeis, valor, aoMudar }: { papeis: PapelDoPdv[]; valor: string; aoMudar: (v: string) => void }) {
  const escolhido = papeis.find((p) => p.id === valor);
  return (
    <label className="pdv-campo">
      <span>Papel</span>
      <select value={valor} onChange={(e) => aoMudar(e.target.value)}>
        <option value="">Sem papel (só os ajustes individuais)</option>
        {papeis.map((p) => <option key={p.id} value={p.id}>{p.nome}</option>)}
      </select>
      <small className="pdv-muted">{escolhido ? `${escolhido.descricao ? `${escolhido.descricao} · ` : ""}Dá: ${resumoDoEfetivo(escolhido.permissoes)}` : "Sem papel, a pessoa só pode o que os ajustes individuais derem."}</small>
    </label>
  );
}

function FormNovaPessoa({ vinculo, papeis, aoCancelar, aoSalvar }: { vinculo: boolean; papeis: PapelDoPdv[]; aoCancelar: () => void; aoSalvar: () => void }) {
  const [clientId] = useState(novoClientId);
  const [contas, setContas] = useState<ContaDoErp[] | null>(vinculo ? null : []);
  const [f, setF] = useState({ nome: "", papelId: "", contaId: "", nomeDoErp: true });
  const { ocupado, erro, setErro, rodar } = useAcao();
  useEffect(() => { if (vinculo) void rodar(async () => setContas(await pdv.contasParaVincular())); }, [vinculo, rodar]);

  const usarNomeDoErp = vinculo && f.nomeDoErp;
  async function salvar() {
    if (vinculo && !f.contaId) return setErro("Escolha a conta do ERP.");
    if (!usarNomeDoErp && f.nome.trim().length < 2) return setErro("Informe o nome da pessoa.");
    const ok = await rodar(() => pdv.cadastrarPessoa(clientId, {
      nome: usarNomeDoErp ? "" : f.nome.trim(), papelId: f.papelId || null, ...(vinculo ? { usuarioErpId: f.contaId } : {}),
    }));
    if (ok !== null) aoSalvar();
  }

  const titulo = vinculo ? "Vincular conta do ERP" : "Cadastrar pessoa só do PDV";
  return (
    <form className="pdv-cartao pdv-form" aria-label={titulo} onSubmit={(e) => { e.preventDefault(); void salvar(); }}>
      <h3>{titulo}</h3>
      <p className="pdv-muted">
        {vinculo
          ? "A pessoa passa a entrar no PDV também pelo login do ERP. Desligar a conta no ERP tira a pessoa do PDV."
          : "A pessoa entra no PDV só pelo aparelho pareado, com nome e senha. Não precisa de conta no ERP."}
      </p>
      {vinculo && (
        <label className="pdv-campo">
          <span>Conta do ERP</span>
          <select value={f.contaId} onChange={(e) => setF({ ...f, contaId: e.target.value })} autoFocus>
            <option value="" disabled>{contas === null ? "Carregando…" : contas.length ? "Escolha" : "Todas as contas ativas já estão vinculadas"}</option>
            {(contas ?? []).map((c) => <option key={c.id} value={c.id}>{c.nome}</option>)}
          </select>
        </label>
      )}
      {vinculo && (
        <label className="pdv-campo pdv-campo-linha">
          <input type="checkbox" checked={f.nomeDoErp} onChange={(e) => setF({ ...f, nomeDoErp: e.target.checked })} /> <span>Usar o nome do ERP</span>
        </label>
      )}
      {!usarNomeDoErp && <TextField label="Nome no PDV" value={f.nome} maxLength={80} onChange={(e) => setF({ ...f, nome: e.target.value })} hint="Aparece na grade de nomes e nos relatórios." autoFocus={!vinculo} />}
      <EscolhaDoPapel papeis={papeis} valor={f.papelId} aoMudar={(papelId) => setF({ ...f, papelId })} />
      {erro && <Alert tone="error">{erro}</Alert>}
      <div className="pdv-acoes">
        <Button type="button" variant="secondary" onClick={aoCancelar}>Cancelar</Button>
        <Button type="submit" disabled={ocupado}>{ocupado ? "Salvando…" : vinculo ? "Vincular" : "Cadastrar"}</Button>
      </div>
    </form>
  );
}

type Ajustes = Partial<Record<ChavePdv, Acoes>>;

/** Só o que mudou: chave com ajuste novo ou alterado → as ações; chave que perdeu o ajuste → null. */
export function ajustesAlterados(antes: Ajustes, depois: Ajustes): AlteracaoDaPessoa["ajustes"] | undefined {
  const mudou = CHAVES_PDV.flatMap((c): Array<[ChavePdv, Acoes | null]> => {
    const a = antes[c];
    const d = depois[c];
    if (!a && !d) return [];
    if (!d) return [[c, null]];
    if (a && ACOES_PDV.every((x) => a[x] === d[x])) return [];
    return [[c, d]];
  });
  return mudou.length ? Object.fromEntries(mudou) : undefined;
}

function FormEditarPessoa({ pessoa, papeis, aoCancelar, aoSalvar }: { pessoa: PessoaDoPdv; papeis: PapelDoPdv[]; aoCancelar: () => void; aoSalvar: () => void }) {
  const [clientId] = useState(novoClientId);
  const [nome, setNome] = useState(pessoa.nome);
  const [papelId, setPapelId] = useState(pessoa.papel?.id ?? "");
  const [ajustes, setAjustes] = useState<Ajustes>(pessoa.ajustes);
  const { ocupado, erro, setErro, rodar } = useAcao();
  const papel = papeis.find((p) => p.id === papelId);
  const nomeDoErp = pessoa.contaDoErp?.nome ?? null;

  async function salvar() {
    if (nome.trim().length < 2) return setErro("Informe o nome da pessoa.");
    const dados: AlteracaoDaPessoa = {
      ...(nome.trim() !== pessoa.nome ? { nome: nome.trim() } : {}),
      ...(papelId !== (pessoa.papel?.id ?? "") ? { papelId: papelId || null } : {}),
    };
    const novosAjustes = ajustesAlterados(pessoa.ajustes, ajustes);
    if (novosAjustes) dados.ajustes = novosAjustes;
    if (Object.keys(dados).length === 0) return aoCancelar();
    const ok = await rodar(() => pdv.alterarPessoa(clientId, pessoa.id, dados));
    if (ok !== null) aoSalvar();
  }

  const mudarAjuste = (chave: ChavePdv, valor: Acoes | null) => {
    const resto = Object.fromEntries(Object.entries(ajustes).filter(([c]) => c !== chave)) as Ajustes;
    setAjustes(valor ? { ...resto, [chave]: valor } : resto);
  };

  return (
    <form className="pdv-cartao pdv-form" aria-label={`Editar ${pessoa.nome}`} onSubmit={(e) => { e.preventDefault(); void salvar(); }}>
      <h3>Editar {pessoa.nome}</h3>
      <TextField label="Nome no PDV" value={nome} maxLength={80} onChange={(e) => setNome(e.target.value)} autoFocus />
      {nomeDoErp && nomeDoErp !== nome && (
        <div className="pdv-acoes pdv-acoes-esquerda"><Button type="button" size="sm" variant="secondary" onClick={() => setNome(nomeDoErp)}>Usar o nome do ERP ({nomeDoErp})</Button></div>
      )}
      <EscolhaDoPapel papeis={papeis} valor={papelId} aoMudar={setPapelId} />
      <h4 className="pdv-subtitulo">Ajuste individual</h4>
      <p className="pdv-muted">
        “Vale o papel”: a pessoa pode o que o papel dá. “Ajuste”: valem só as ações marcadas, no lugar do papel.
        Um ajuste sem nenhuma ação marcada bloqueia a área, mesmo que o papel permita.
      </p>
      {CHAVES_PDV.map((c) => (
        <AjusteDaChave key={c} chave={c} doPapel={papel?.permissoes[c]} ajuste={ajustes[c] ?? null} aoMudar={(v) => mudarAjuste(c, v)} />
      ))}
      {erro && <Alert tone="error">{erro}</Alert>}
      <div className="pdv-acoes">
        <Button type="button" variant="secondary" onClick={aoCancelar}>Cancelar</Button>
        <Button type="submit" disabled={ocupado}>{ocupado ? "Salvando…" : "Salvar"}</Button>
      </div>
    </form>
  );
}

function AjusteDaChave({ chave, doPapel, ajuste, aoMudar }: { chave: ChavePdv; doPapel: Acoes | undefined; ajuste: Acoes | null; aoMudar: (v: Acoes | null) => void }) {
  const rotulo = ROTULO_CHAVE[chave];
  const nome = `pdv-ajuste-${chave}`;
  return (
    <fieldset className="pdv-ajuste" aria-label={`Ajuste de ${rotulo}`}>
      <legend>{rotulo}</legend>
      <div className="pdv-segmentos">
        <label className={ajuste ? "" : "ativo"}>
          <input type="radio" name={nome} checked={!ajuste} onChange={() => aoMudar(null)} /> Vale o papel
        </label>
        <label className={ajuste ? "ativo" : ""}>
          <input type="radio" name={nome} checked={Boolean(ajuste)} onChange={() => aoMudar({ ...(doPapel ?? NADA) })} /> Ajuste
        </label>
      </div>
      {!ajuste && <small className="pdv-muted">Sem ajuste: {resumoDasAcoes(doPapel) ?? "o papel não dá nada aqui"}.</small>}
      {ajuste && (
        <>
          <div className="pdv-dias">
            {ACOES_PDV.map((a) => (
              <label key={a} className={ajuste[a] ? "ativo" : ""}>
                <input type="checkbox" checked={ajuste[a]} onChange={(e) => aoMudar({ ...ajuste, [a]: e.target.checked })} aria-label={`${rotulo}: ${ROTULO_ACAO[a]}`} /> {ROTULO_ACAO[a]}
              </label>
            ))}
          </div>
          {zerado(ajuste)
            ? <Alert tone="warning">Ajuste zerado: bloqueia {rotulo.toLowerCase()} para esta pessoa, mesmo que o papel permita.</Alert>
            : <small className="pdv-muted">Com ajuste: {resumoDasAcoes(ajuste)}.</small>}
        </>
      )}
    </fieldset>
  );
}
