// Pessoas → Experiência: quem está em contrato de experiência (ou teste sem registro), quanto falta para
// cada prazo e a avaliação para decidir se fica. O desligamento em si é feito em Rescisões.
import { ChevronDown } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import {
  type DadosAvaliacao, type LinhaExperiencia, type ListaExperiencia, type PrazosExperiencia,
  getExperiencias, salvarAvaliacaoExperiencia, salvarPrazosExperiencia,
} from "../../api/experiencia";
import { useSession } from "../../context/SessionContext";
import { Alert, EmptyState, StatusBadge } from "../../design-system";
import { hasPermission } from "../../lib/permissions";
import { Ficha } from "./experiencia/Ficha";
import { FormPrazos } from "./experiencia/FormPrazos";
import { agrupar, diaBr, marcasDaBarra, prazoEmTexto, situacaoDe } from "./experiencia/experienciaTela";
import "./experiencia/experiencia.css";

const MODULO = "employee-probation";
const mensagem = (e: unknown, padrao: string) => (e instanceof Error ? e.message : padrao);

function Barra({ linha }: { linha: LinhaExperiencia }) {
  const { andado, divisa } = marcasDaBarra(linha);
  return (
    <span className="ex-barra" aria-hidden="true">
      <span className="ex-barra-andado" style={{ width: `${andado}%` }} />
      {divisa !== null && <span className="ex-barra-divisa" style={{ left: `${divisa}%` }} />}
    </span>
  );
}

export function Experiencia() {
  const { user } = useSession();
  const [dados, setDados] = useState<ListaExperiencia | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [retorno, setRetorno] = useState<{ id: string; tom: "success" | "error"; texto: string } | null>(null);
  // O que foi digitado e ainda não gravado: fechar o cartão sem querer não pode apagar.
  const [rascunhos, setRascunhos] = useState<Record<string, DadosAvaliacao>>({});
  const [aberta, setAberta] = useState<string | null>(null);
  const [incluindo, setIncluindo] = useState("");
  const [ocupado, setOcupado] = useState(false);
  const podeEditar = hasPermission(user, MODULO, "edit");

  const carregar = useCallback(async () => {
    try {
      setDados(await getExperiencias());
      setErro(null);
      return true;
    } catch (e) {
      setErro(mensagem(e, "Não consegui carregar as experiências."));
      return false;
    }
  }, []);
  useEffect(() => { void carregar(); }, [carregar]);

  // O resultado aparece onde a pessoa está mexendo, não no topo da lista.
  const executar = async (id: string, acao: () => Promise<unknown>, textoOk: string) => {
    setOcupado(true);
    setRetorno(null);
    try {
      await acao();
    } catch (e) {
      setRetorno({ id, tom: "error", texto: mensagem(e, "Não consegui gravar.") });
      setOcupado(false);
      return false;
    }
    const atualizou = await carregar();
    setRetorno(atualizou
      ? { id, tom: "success", texto: textoOk }
      : { id, tom: "error", texto: "Gravado, mas não consegui atualizar a lista. Recarregue a tela antes de gravar de novo." });
    setOcupado(false);
    return atualizou;
  };

  const retornoDe = (id: string) => retorno?.id === id && <Alert tone={retorno.tom}>{retorno.texto}</Alert>;

  const abrir = (id: string, alvo: HTMLElement) => {
    const fechar = aberta === id;
    setAberta(fechar ? null : id);
    setRetorno(null);
    // O detalhe abre abaixo do cartão: leva o cartão para o topo para não ficar escondido.
    if (!fechar) requestAnimationFrame(() => alvo.scrollIntoView?.({ behavior: "smooth", block: "start" }));
  };

  if (!dados) {
    return (
      <section className="panel ex-tela" aria-busy={!erro}>
        <h2 className="ex-sr">Experiência</h2>
        {erro ? <Alert tone="error">{erro}</Alert> : <p className="ex-sub">Carregando…</p>}
      </section>
    );
  }

  const grupos = agrupar(dados.linhas);
  const escolhido = dados.fora.find((p) => p.employeeId === incluindo);

  const cartao = (l: LinhaExperiencia) => {
    const s = situacaoDe(l);
    const estaAberta = aberta === l.employeeId;
    const contrato = l.tipo === "TESTE" ? "teste sem registro" : `${l.dias1}${l.dias2 ? ` + ${l.dias2}` : ""} dias`;
    return (
      <li key={l.employeeId} className={`ex-cartao ex-cartao--${l.situacao.toLowerCase()}`}>
        <button type="button" className="ex-resumo" aria-expanded={estaAberta} onClick={(e) => abrir(l.employeeId, e.currentTarget)}>
          <span className="ex-quem">
            <strong>{l.apelido ?? l.nome}</strong>
            <small>{[l.cargo, contrato].filter(Boolean).join(" · ")}</small>
          </span>
          <span className="ex-prazo">
            <span className="ex-prazo-texto">{prazoEmTexto(l)}</span>
            <Barra linha={l} />
            <small>Início {diaBr(l.inicio)}{l.decidirAte !== l.fim ? ` · decidir até ${diaBr(l.decidirAte)}` : ""}</small>
          </span>
          <StatusBadge tone={s.tom}>{s.texto}</StatusBadge>
          <ChevronDown size={16} aria-hidden="true" className="ex-seta" />
        </button>
        {estaAberta && retornoDe(l.employeeId)}
        {estaAberta && (
          <Ficha key={`${l.employeeId}-${l.etapa}`} linha={l} podeEditar={podeEditar} ocupado={ocupado}
            rascunho={rascunhos[`${l.employeeId}-${l.etapa}`]}
            onRascunho={(d) => setRascunhos((r) => ({ ...r, [`${l.employeeId}-${l.etapa}`]: d }))}
            onAvaliar={async (etapa: 1 | 2, d: DadosAvaliacao) => {
              const ok = await executar(l.employeeId, () => salvarAvaliacaoExperiencia(l.employeeId, etapa, d), `Avaliação de ${l.nome} gravada.`);
              if (ok) setRascunhos(({ [`${l.employeeId}-${etapa}`]: _gravado, ...resto }) => resto);
              return ok;
            }}
            onPrazos={(d: PrazosExperiencia) => executar(l.employeeId, () => salvarPrazosExperiencia(l.employeeId, d), `Prazos de ${l.nome} gravados.`)} />
        )}
      </li>
    );
  };

  return (
    <section className="panel ex-tela" aria-labelledby="ex-titulo">
      {/* O cabeçalho do sistema já mostra o título e a descrição da tela. */}
      <h2 id="ex-titulo" className="ex-sr">Experiência</h2>
      <p className="ex-sr" role="status" aria-live="polite">{retorno?.tom === "success" ? retorno.texto : ""}</p>
      {erro && <Alert tone="error">{erro}</Alert>}

      {dados.linhas.length === 0 && <EmptyState title="Ninguém em experiência" description="Quem for admitido aparece aqui com os prazos." />}

      {dados.linhas.length > 0 && (
        <>
          <div className="ex-grupo">
            <h3>Decidir agora <span>{grupos.decidir.length}</span></h3>
            {grupos.decidir.length === 0 ? <p className="ex-sub">Nenhum prazo nos próximos 30 dias.</p> : <ul>{grupos.decidir.map(cartao)}</ul>}
          </div>
          <div className="ex-grupo">
            <h3>Em experiência <span>{grupos.andamento.length}</span></h3>
            {grupos.andamento.length > 0 && <ul>{grupos.andamento.map(cartao)}</ul>}
          </div>
        </>
      )}

      {grupos.resolvidos.length > 0 && (
        <details className="ex-grupo" open={grupos.resolvidos.some((l) => l.employeeId === aberta) || undefined}>
          <summary>Já resolvidos <span>{grupos.resolvidos.length}</span></summary>
          <ul>{grupos.resolvidos.map(cartao)}</ul>
        </details>
      )}

      {podeEditar && dados.fora.length > 0 && (
        <details className="ex-grupo ex-incluir">
          <summary>Incluir alguém que não apareceu</summary>
          {retornoDe("incluir")}
          <label className="ex-campo">
            <span>Funcionário</span>
            <select value={incluindo} onChange={(e) => setIncluindo(e.target.value)}>
              <option value="">Escolha…</option>
              {dados.fora.map((p) => <option key={p.employeeId} value={p.employeeId}>{p.nome}</option>)}
            </select>
          </label>
          {escolhido && (
            <FormPrazos key={escolhido.employeeId} ocupado={ocupado}
              inicial={{ inicio: "", dias1: 45, dias2: escolhido.tipo === "TESTE" ? 0 : 45, dispensado: false, observacao: null }}
              semProrrogacao={escolhido.tipo === "TESTE"}
              onSalvar={async (d) => { if (await executar("incluir", () => salvarPrazosExperiencia(escolhido.employeeId, d), `${escolhido.nome} incluído.`)) setIncluindo(""); }} />
          )}
        </details>
      )}
    </section>
  );
}
