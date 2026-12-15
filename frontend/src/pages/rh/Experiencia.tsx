// Pessoas → Experiência: os prazos que ainda dá para cumprir, por data, e a avaliação para decidir se fica. O desligamento em si é feito em Rescisões.
import { ChevronDown } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import {
  type DadosAvaliacao, type LinhaExperiencia, type ListaExperiencia, type PrazosExperiencia,
  getExperiencias, salvarAvaliacaoExperiencia, salvarPrazosExperiencia,
} from "../../api/experiencia";
import { useSession } from "../../context/SessionContext";
import { Alert, Button, EmptyState } from "../../design-system";
import { hasPermission } from "../../lib/permissions";
import { Ficha } from "./experiencia/Ficha";
import { FormPrazos } from "./experiencia/FormPrazos";
import { type ComPrazo, diaBr, diaDaSemana, oQueFazer, quantoFalta, separar, situacaoDe, terminouEm, urgencia } from "./experiencia/experienciaTela";
import "./experiencia/experiencia.css";

const MODULO = "employee-probation";
const mensagem = (e: unknown, padrao: string) => (e instanceof Error ? e.message : padrao);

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
    if (!fechar) requestAnimationFrame(() => alvo.scrollIntoView?.({ behavior: window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth", block: "start" }));
  };

  if (!dados) {
    return (
      <section className="panel ex-tela" aria-busy={!erro}>
        <h2 className="ex-sr">Experiência</h2>
        {erro ? (
          <>
            <Alert tone="error">{erro}</Alert>
            <Button variant="secondary" onClick={() => { void carregar(); }}>Tentar de novo</Button>
          </>
        ) : <p className="ex-sub">Carregando…</p>}
      </section>
    );
  }

  const { prazos, consulta } = separar(dados.linhas);
  const escolhido = dados.fora.find((p) => p.employeeId === incluindo);

  const cartao = (l: LinhaExperiencia) => {
    const prazo = l.proximo ? (l as ComPrazo) : null;
    const estaAberta = aberta === l.employeeId;
    const contrato = `${l.dias1}${l.dias2 ? ` + ${l.dias2}` : ""} dias`;
    return (
      <li key={l.employeeId} className={`ex-cartao${prazo ? ` ex-cartao--${urgencia(prazo.proximo.faltam)}` : ""}`}>
        <button type="button" className="ex-resumo" aria-expanded={estaAberta} onClick={(e) => abrir(l.employeeId, e.currentTarget)}>
          <span className="ex-quem">
            <strong>{l.apelido ?? l.nome}</strong>
            <small>{[l.cargo, contrato].filter(Boolean).join(" · ")}</small>
          </span>
          {prazo ? (
            <span className="ex-fazer">
              <strong>{oQueFazer(prazo)}</strong>
              <small>
                {prazo.proximo.ultimo && <b className="ex-ultimo">Último prazo</b>}
                {prazo.proximo.decidirAte !== prazo.proximo.data && ` Contrato termina em ${diaBr(prazo.proximo.data)}.`}
                {prazo.proximo.depois && ` Depois: ${diaBr(prazo.proximo.depois)} (último prazo).`}
                {prazo.proximo.assinarAte && ` Prorrogação decidida: o documento precisa estar assinado até ${diaBr(prazo.proximo.assinarAte)}.`}
              </small>
            </span>
          ) : (
            <span className="ex-fazer">
              <span>{l.desfecho?.texto ?? `${terminouEm(l)}. ${situacaoDe(l).texto}.`}</span>
              {l.desfecho?.rescisao === "LANCADA" && <small>Rescisão lançada.</small>}
              {l.desfecho?.rescisao === "PENDENTE" && <small className="ex-falta ex-falta--perto">Rescisão ainda não lançada.</small>}
            </span>
          )}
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

      {dados.linhas.length === 0 && <EmptyState title="Ninguém em experiência" description="Aparece aqui quem tem a data de registro em carteira no cadastro." />}

      {dados.linhas.length > 0 && (
        <div className="ex-grupo">
          <h3>Prazos que não podemos perder</h3>
          {prazos.length === 0 && <p className="ex-sub">Nenhum prazo pela frente.</p>}
          {prazos.map((p) => (
            <section key={p.data} className="ex-data" aria-label={`Prazo de ${diaBr(p.data)}`}>
              <h4>
                <strong>{diaBr(p.data)}</strong>
                <span>{diaDaSemana(p.data)}</span>
                <em className={`ex-falta ex-falta--${urgencia(p.linhas[0].proximo.faltam)}`}>{quantoFalta(p.linhas[0].proximo.faltam)}</em>
              </h4>
              <ul>{p.linhas.map(cartao)}</ul>
            </section>
          ))}
        </div>
      )}

      {consulta.length > 0 && (
        <details className="ex-grupo" open={consulta.some((l) => l.employeeId === aberta) || undefined}>
          <summary>Consulta: já passou ou resolvido <span>{consulta.length}</span></summary>
          <ul>{consulta.map(cartao)}</ul>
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
              inicial={{ inicio: "", dias1: 45, dias2: 45, dispensado: false, observacao: null }}
              onSalvar={async (d) => { if (await executar("incluir", () => salvarPrazosExperiencia(escolhido.employeeId, d), `${escolhido.nome} incluído.`)) setIncluindo(""); }} />
          )}
        </details>
      )}
    </section>
  );
}
