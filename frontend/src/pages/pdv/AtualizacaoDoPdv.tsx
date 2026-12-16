// "Atualização" na gestão do aparelho (plano docs/pdv/PLANO_ATUALIZACAO.md, U3): a versão instalada, a versão nova
// já baixada e conferida, o que mudou, se as condições para trocar estão em ordem e o botão que pede a troca ao
// atualizador (U5). Quem troca é o atualizador, fora do programa; esta tela só pede e acompanha.
import { CircleAlert, CircleCheck } from "lucide-react";
import { useCallback, useEffect, useState } from "react";

import { atualizacaoDoPdv, type PainelDeAtualizacao, type ResultadoDaAtualizacao } from "../../api/pdv";
import { Alert, Button } from "../../design-system";
import { Aviso } from "../../ui";
import { dataDeHoje, dataEmPortugues, situacaoDoPrazo } from "./avisoDeAtualizacao";
import "./entrada.css";
import { mensagemDe } from "./useAcao";
import { conferirVersaoDoPdv } from "./versaoDoPdv";

/** O texto do prazo de uma atualização obrigatória: sempre visível, mais forte nos últimos dias. */
export function AvisoDoPrazo({ limite, hoje = dataDeHoje() }: { limite: string | undefined; hoje?: string }) {
  const { situacao, diasRestantes } = situacaoDoPrazo(limite, hoje);
  if (situacao === "sem-prazo" || !limite) return null;
  const data = dataEmPortugues(limite);
  if (situacao === "vencido") {
    return <Aviso tom="erro" titulo={`O prazo desta atualização venceu em ${data}`}>A emissão de notas pode ser recusada até a loja atualizar.</Aviso>;
  }
  const dias = diasRestantes === 0 ? "termina hoje" : diasRestantes === 1 ? "falta 1 dia" : `faltam ${diasRestantes} dias`;
  return (
    <Aviso tom={situacao === "ultimos-dias" ? "erro" : "aviso"} titulo={`Atualização obrigatória até ${data}: ${dias}`}>
      A venda continua normal. Depois do prazo, a emissão de notas pode ser recusada.
    </Aviso>
  );
}

const INTERVALO_DO_ACOMPANHAMENTO_MS = 4000;

function ResultadoDaUltima({ resultado, aoEntender }: { resultado: ResultadoDaAtualizacao; aoEntender: () => void }) {
  const deuCerto = resultado.resultado === "atualizada";
  const titulo = { atualizada: `Atualizada para a versão ${resultado.versao}`, voltou: `A atualização para ${resultado.versao} não deu certo`, recusada: `A atualização para ${resultado.versao} não começou`, falhou: `A atualização para ${resultado.versao} falhou` }[resultado.resultado];
  return (
    <Aviso tom={deuCerto ? "aviso" : "erro"} titulo={titulo}>
      {resultado.motivo} <Button size="sm" variant="secondary" onClick={aoEntender}>Entendi</Button>
    </Aviso>
  );
}

export function AtualizacaoDoPdv() {
  const [painel, setPainel] = useState<PainelDeAtualizacao | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [procurando, setProcurando] = useState(false);
  const [confirmando, setConfirmando] = useState(false);
  const [pedindo, setPedindo] = useState(false);

  const executar = useCallback(async (chamada: () => Promise<PainelDeAtualizacao>) => {
    setErro(null);
    try {
      setPainel(await chamada());
    } catch (falha) {
      setErro(mensagemDe(falha));
    }
  }, []);
  useEffect(() => { void executar(atualizacaoDoPdv.painel); }, [executar]);
  // A gestão não tem o topo da loja, que é quem recarrega as telas: aqui elas recarregam ao terminar a troca.
  const instalada = painel && !painel.emAndamento ? painel.versaoInstalada : undefined;
  useEffect(() => conferirVersaoDoPdv(instalada), [instalada]);

  // Durante a troca o programa para e volta: erro de conexão aqui é esperado e não vira alerta.
  const emAndamento = painel?.emAndamento ?? false;
  useEffect(() => {
    if (!emAndamento) return;
    const intervalo = setInterval(() => { atualizacaoDoPdv.painel().then(setPainel, () => undefined); }, INTERVALO_DO_ACOMPANHAMENTO_MS);
    return () => clearInterval(intervalo);
  }, [emAndamento]);

  async function atualizarAgora(versao: string) {
    setPedindo(true);
    setErro(null);
    try {
      await atualizacaoDoPdv.aplicar(versao);
      setConfirmando(false);
      setPainel(await atualizacaoDoPdv.painel());
    } catch (falha) {
      setErro(mensagemDe(falha));
    }
    setPedindo(false);
  }

  async function entendi() {
    await executar(async () => { await atualizacaoDoPdv.dispensarResultado(); return atualizacaoDoPdv.painel(); });
  }

  async function procurar() {
    setProcurando(true);
    await executar(atualizacaoDoPdv.procurar);
    setProcurando(false);
  }

  if (erro && !painel) return <Alert tone="error">{erro} <Button size="sm" variant="secondary" onClick={() => void executar(atualizacaoDoPdv.painel)}>Tentar de novo</Button></Alert>;
  if (!painel) return <p className="pdv-muted">Carregando…</p>;

  const { disponivel, condicoes } = painel;
  return (
    <section className="pdv-atualizacao" aria-label="Atualização do PDV">
      <h2>Atualização do PDV</h2>
      <p>Versão instalada: <strong>{painel.versaoInstalada}</strong>{painel.canal && ` · canal ${painel.canal === "piloto" ? "piloto" : "estável"}`}</p>
      {erro && <Alert tone="error">{erro}</Alert>}
      {painel.emAndamento && <Aviso tom="aviso" titulo="Atualizando, aguarde">A troca está em andamento. Os aparelhos podem ficar fora do ar por alguns minutos e recarregam sozinhos no fim.</Aviso>}
      {!painel.emAndamento && painel.resultado && <ResultadoDaUltima resultado={painel.resultado} aoEntender={() => void entendi()} />}

      {!painel.ativa && (
        <Aviso tom="aviso" titulo="A atualização pela internet não está ligada nesta loja">
          {painel.problema ?? "Quem instalou o PDV precisa informar de onde vêm as versões."}
        </Aviso>
      )}

      {painel.ativa && !disponivel && <p><CircleCheck size={16} aria-hidden /> O PDV está na versão mais recente que a loja conhece.</p>}

      {disponivel && (
        <article className="pdv-atualizacao__nova">
          <h3>Atualização disponível: {disponivel.versao}</h3>
          <p>Publicada em {new Date(disponivel.publicadaEm).toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo" })}. Já baixada e conferida.</p>
          <AvisoDoPrazo limite={disponivel.obrigatoriaAte} />
          <div className="pdv-atualizacao__mudancas">
          <h4>O que mudou</h4>
          <ul>{disponivel.mudancas.map((m) => <li key={m}>{m}</li>)}</ul>
          </div>
          <div className="pdv-atualizacao__troca">
          {condicoes && (
            <>
              <h4>Para atualizar, a loja precisa estar assim</h4>
              <ul className="pdv-atualizacao__condicoes">
                {condicoes.itens.map((c) => (
                  <li key={c.id} data-ok={c.ok}>
                    {c.ok ? <CircleCheck size={16} aria-label="em ordem" /> : <CircleAlert size={16} aria-label="pendente" />} {c.texto}
                  </li>
                ))}
              </ul>
            </>
          )}
          {!painel.aplicacaoLigada && <p className="pdv-muted">Esta loja ainda não tem o atualizador instalado: quem instalou o PDV precisa ligá-lo. A versão fica baixada e conferida.</p>}
          {painel.aplicacaoLigada && !painel.emAndamento && !confirmando && (
            <>
              <Button disabled={!condicoes?.pode} onClick={() => setConfirmando(true)}>Atualizar agora</Button>
              {condicoes && !condicoes.pode && <p className="pdv-muted">Falta: {condicoes.itens.filter((c) => !c.ok).map((c) => c.texto.replace(/\.$/, "")).join("; ")}. Resolva e toque em "Procurar agora".</p>}
            </>
          )}
          {painel.aplicacaoLigada && !painel.emAndamento && confirmando && (
            <Aviso tom="aviso" titulo={`Atualizar o PDV para a versão ${disponivel.versao}?`}>
              A loja para por alguns minutos e os aparelhos ficam fora do ar. Antes de trocar, o PDV faz uma cópia de segurança do banco; se algo der errado, volta sozinho para a versão {painel.versaoInstalada}.{" "}
              <Button size="sm" disabled={pedindo} onClick={() => void atualizarAgora(disponivel.versao)}>{pedindo ? "Pedindo…" : "Sim, atualizar"}</Button>{" "}
              <Button size="sm" variant="secondary" disabled={pedindo} onClick={() => setConfirmando(false)}>Agora não</Button>
            </Aviso>
          )}
          </div>
        </article>
      )}

      {painel.ativa && (
        <p>
          <Button size="sm" variant="secondary" disabled={procurando} onClick={() => void procurar()}>{procurando ? "Procurando…" : "Procurar agora"}</Button>
          {painel.ultimaProcura && <span className="pdv-muted"> Última procura: {new Date(painel.ultimaProcura).toLocaleString("pt-BR")}</span>}
        </p>
      )}
      {painel.ativa && painel.ultimoErro && <Aviso tom="aviso" titulo="Na última procura não deu certo">{painel.ultimoErro}</Aviso>}
    </section>
  );
}
