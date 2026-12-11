// "Atualização" na gestão do aparelho (plano docs/pdv/PLANO_ATUALIZACAO.md, U3): a versão instalada, a versão nova
// já baixada e conferida, o que mudou e se as condições para trocar estão em ordem. Ainda não aplica nada.
import { CircleAlert, CircleCheck } from "lucide-react";
import { useCallback, useEffect, useState } from "react";

import { atualizacaoDoPdv, type PainelDeAtualizacao } from "../../api/pdv";
import { Alert, Button } from "../../design-system";
import { Aviso } from "../../ui";
import { dataDeHoje, dataEmPortugues, situacaoDoPrazo } from "./avisoDeAtualizacao";
import { mensagemDe } from "./useAcao";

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

export function AtualizacaoDoPdv() {
  const [painel, setPainel] = useState<PainelDeAtualizacao | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [procurando, setProcurando] = useState(false);

  const executar = useCallback(async (chamada: () => Promise<PainelDeAtualizacao>) => {
    setErro(null);
    try {
      setPainel(await chamada());
    } catch (falha) {
      setErro(mensagemDe(falha));
    }
  }, []);
  useEffect(() => { void executar(atualizacaoDoPdv.painel); }, [executar]);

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

      {!painel.ativa && (
        <Aviso tom="aviso" titulo="A atualização pela internet não está ligada nesta loja">
          {painel.problema ?? "Quem instalou o PDV precisa informar de onde vêm as versões."}
        </Aviso>
      )}

      {painel.ativa && !disponivel && <p><CircleCheck size={16} aria-hidden /> O PDV está na versão mais recente que a loja conhece.</p>}

      {disponivel && (
        <article className="pdv-atualizacao__nova">
          <h3>Atualização disponível: {disponivel.versao}</h3>
          <p>Publicada em {dataEmPortugues(disponivel.publicadaEm)}. Já baixada e conferida.</p>
          <AvisoDoPrazo limite={disponivel.obrigatoriaAte} />
          <h4>O que mudou</h4>
          <ul>{disponivel.mudancas.map((m) => <li key={m}>{m}</li>)}</ul>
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
          <p className="pdv-muted">A instalação por este botão chega numa próxima etapa. Por enquanto a versão fica pronta, conferida e guardada.</p>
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
