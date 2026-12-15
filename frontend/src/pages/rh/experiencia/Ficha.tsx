// O que aparece ao abrir uma pessoa: o que o sistema registrou, a avaliação do período e os prazos.
import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import {
  type DadosAvaliacao, type DecisaoExperiencia, type IndicadoresExperiencia, type LinhaExperiencia, type PrazosExperiencia,
  getIndicadoresExperiencia,
} from "../../../api/experiencia";
import { Alert, Button, useFormatCurrency } from "../../../design-system";
import { ROTAS_RH } from "../rotasRh";
import { FormPrazos } from "./FormPrazos";
import { CRITERIOS, ROTULO_DECISAO, diaBr } from "./experienciaTela";

type Props = {
  linha: LinhaExperiencia;
  podeEditar: boolean;
  ocupado: boolean;
  onAvaliar: (etapa: 1 | 2, dados: DadosAvaliacao) => Promise<boolean>;
  onPrazos: (dados: PrazosExperiencia) => Promise<boolean>;
  rascunho?: DadosAvaliacao;
  onRascunho: (dados: DadosAvaliacao) => void;
};

function avaliacaoInicial(linha: LinhaExperiencia): DadosAvaliacao {
  const a = linha.avaliacoes.find((x) => x.etapa === linha.etapa);
  return {
    pontualidade: a?.pontualidade ?? null, qualidade: a?.qualidade ?? null, equipe: a?.equipe ?? null,
    postura: a?.postura ?? null, comentario: a?.comentario ?? null, decisao: a?.decisao ?? null,
  };
}

function Fatos({ id }: { id: string }) {
  const [dados, setDados] = useState<IndicadoresExperiencia | null>(null);
  const [falhou, setFalhou] = useState(false);
  useEffect(() => {
    let vivo = true;
    getIndicadoresExperiencia(id).then((d) => vivo && setDados(d)).catch(() => vivo && setFalhou(true));
    return () => { vivo = false; };
  }, [id]);

  if (falhou) return <Alert tone="error">Não consegui carregar faltas, atrasos e ocorrências.</Alert>;
  if (!dados) return <p className="ex-sub">Buscando faltas, atrasos e ocorrências…</p>;
  const numeros = [
    { rotulo: "Faltas", valor: String(dados.faltas.length), alerta: dados.faltas.length > 0 },
    { rotulo: "Atestados", valor: dados.atestados ? String(dados.atestados.length) : "sem acesso", alerta: false },
    // Sem ponto apurado não se afirma zero.
    { rotulo: "Dias com atraso", valor: dados.atrasos ? String(dados.atrasos.dias) : "sem ponto", alerta: (dados.atrasos?.dias ?? 0) > 0 },
    { rotulo: "Ocorrências", valor: dados.ocorrencias ? String(dados.ocorrencias.length) : "sem acesso", alerta: (dados.ocorrencias?.length ?? 0) > 0 },
  ];
  return (
    <div className="ex-fatos">
      <p className="ex-sub">Registrado no sistema de {diaBr(dados.de)} a {diaBr(dados.ate)}</p>
      <dl className="ex-numeros">
        {numeros.map((n) => (
          <div key={n.rotulo} className={n.alerta ? "ex-numero ex-numero--alerta" : "ex-numero"}>
            <dt>{n.rotulo}</dt>
            <dd>{n.valor}</dd>
          </div>
        ))}
      </dl>
      {dados.faltas.length > 0 && <p className="ex-sub">Faltas em {dados.faltas.map(diaBr).join(", ")}</p>}
      {dados.atrasos && dados.atrasos.minutos > 0 && <p className="ex-sub">{dados.atrasos.minutos} minutos de atraso no total</p>}
      {dados.ocorrencias && dados.ocorrencias.length > 0 && (
        <ul className="ex-ocorrencias">
          {dados.ocorrencias.map((o, i) => <li key={`${o.data}-${i}`}><strong>{diaBr(o.data)}</strong> {o.tipo}: {o.descricao}</li>)}
        </ul>
      )}
    </div>
  );
}

export function Ficha({ linha, podeEditar, ocupado, onAvaliar, onPrazos, rascunho, onRascunho }: Props) {
  const [ajustando, setAjustando] = useState(false);
  const moeda = useFormatCurrency();
  const ultima = linha.dias2 === 0 || linha.etapa === 2;
  const opcoes: DecisaoExperiencia[] = ultima ? ["EFETIVAR", "ENCERRAR"] : ["PRORROGAR", "ENCERRAR"];
  const bruto = rascunho ?? avaliacaoInicial(linha);
  // Decisão que o contrato deixou de oferecer (prorrogação retirada) não vale.
  const form = bruto.decisao && !opcoes.includes(bruto.decisao) ? { ...bruto, decisao: null } : bruto;
  const setForm = onRascunho;
  const anterior = linha.etapa === 2 ? linha.avaliacoes.find((a) => a.etapa === 1) : undefined;
  const salvo = linha.avaliacoes.find((a) => a.etapa === linha.etapa);
  const faltaMotivo = form.decisao === "ENCERRAR" && (form.comentario?.trim().length ?? 0) < 5;

  return (
    <div className="ex-ficha">
      {linha.diasAntesDoRegistro > 0 && (
        <Alert tone="warning">
          Há {linha.diasAntesDoRegistro} dias de trabalho antes de {diaBr(linha.inicio)}. Isso permite contestar a experiência: confirme com a contabilidade.
        </Alert>
      )}
      {linha.seguiuSemDecisao && (
        <p className="ex-sub">
          O primeiro período terminou em {diaBr(linha.fim1)} sem decisão registrada e o sistema seguiu para o último prazo. Se a prorrogação foi assinada,
          está tudo certo; se não, fale com a contabilidade.
        </p>
      )}
      {linha.saidaAnterior && (
        <Alert tone="warning">
          Já trabalhou aqui antes (saiu em {diaBr(linha.saidaAnterior)}). Nova experiência para quem volta pode ser contestada (CLT art. 452): confirme com a contabilidade.
        </Alert>
      )}
      {linha.indenizacaoSeDesligarHoje !== null && linha.situacao !== "DESLIGADO" && (
        <p className="ex-custo">
          Desligar hoje, antes do fim: indenização estimada de <strong>{moeda(linha.indenizacaoSeDesligarHoje)}</strong> (metade dos dias que faltam,
          se o contrato não tiver cláusula de rescisão antecipada), mais a multa do FGTS. Encerrar na data do fim não tem essa indenização.
        </p>
      )}

      {/* Mudar o período refaz a busca. */}
      <Fatos key={`${linha.inicio}-${linha.dias1}-${linha.dias2}`} id={linha.employeeId} />

      {anterior && (
        <p className="ex-sub">
          No primeiro período: {anterior.decisao ? ROTULO_DECISAO[anterior.decisao] : "sem decisão"}
          {anterior.comentario ? ` — ${anterior.comentario}` : ""}
        </p>
      )}

      <form className="ex-avaliacao" onSubmit={(e) => { e.preventDefault(); void onAvaliar(linha.etapa, form); }}>
        <h4>{linha.etapa === 2 ? "Avaliação da prorrogação" : "Avaliação do primeiro período"}</h4>
        <div className="ex-notas">
          {CRITERIOS.map((c) => (
            <fieldset key={c.chave} disabled={!podeEditar}>
              <legend>{c.rotulo}</legend>
              <div className="ex-escala">
                {[1, 2, 3, 4, 5].map((n) => (
                  <label key={n}>
                    <input type="radio" name={`${linha.employeeId}-${c.chave}`} checked={form[c.chave] === n} onChange={() => setForm({ ...form, [c.chave]: n })} />
                    <span>{n}</span>
                  </label>
                ))}
              </div>
            </fieldset>
          ))}
        </div>
        <fieldset disabled={!podeEditar} className="ex-decisao">
          <legend>Decisão</legend>
          <label className="ex-opcao">
            <input type="radio" name={`${linha.employeeId}-decisao`} checked={form.decisao === null} onChange={() => setForm({ ...form, decisao: null })} />
            <span>Ainda não decidi</span>
          </label>
          {opcoes.map((d) => (
            <label key={d} className={`ex-opcao ex-opcao--${d.toLowerCase()}`}>
              <input type="radio" name={`${linha.employeeId}-decisao`} checked={form.decisao === d} onChange={() => setForm({ ...form, decisao: d })} />
              <span>{ROTULO_DECISAO[d]}</span>
            </label>
          ))}
        </fieldset>
        <label className="ex-campo">
          <span>{form.decisao === "ENCERRAR" ? "Motivo (obrigatório)" : "Observações"}</span>
          <textarea rows={3} maxLength={1000} value={form.comentario ?? ""} disabled={!podeEditar || ocupado}
            onChange={(e) => setForm({ ...form, comentario: e.target.value })} />
        </label>
        {salvo && <p className="ex-sub">Última gravação: {salvo.autor ?? "—"} em {new Date(salvo.em).toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo" })}</p>}
        <div className="ex-acoes">
          {podeEditar && <Button type="submit" disabled={ocupado || faltaMotivo}>Salvar avaliação</Button>}
          {podeEditar && <Button variant="secondary" aria-expanded={ajustando} onClick={() => setAjustando((v) => !v)}>Ajustar prazos</Button>}
          {linha.decisao === "ENCERRAR" && linha.situacao !== "DESLIGADO" && <Link className="ex-link" to={ROTAS_RH.rescisoes}>Ir para Rescisões</Link>}
        </div>
      </form>

      {ajustando && <FormPrazos inicial={linha} ocupado={ocupado} onSalvar={async (d) => { if (await onPrazos(d)) setAjustando(false); }} />}
    </div>
  );
}
