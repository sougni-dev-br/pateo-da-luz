// Corrigir o que foi registrado errado num pagamento de conta já fechada (forma, maquininha, NSU, autorização).
// O total não muda; pede motivo e senha de supervisor.
import { Pencil } from "lucide-react";
import { useState } from "react";

import { FORMAS, ROTULO_FORMA, novoClientId, pdv, type Forma, type ContaFechada, type ContasParaCorrigir, type PagamentoDeContaFechada } from "../../api/pdv";
import { BANDEIRAS } from "../../api/pdvFiscal";
import { Dialog } from "../../components/ui/Dialog";
import { Alert, Button, Select, TextField } from "../../design-system";
import { reais } from "../../lib/dinheiro";
import { CamposDaMaquininha, useMaquininha } from "./Maquininha";
import { ondeEsta } from "./ondeEsta";
import { PinDeSupervisor, type PedidoDeAutorizacao } from "./PinDeSupervisor";
import { mensagemDe, useAcao } from "./useAcao";

const COM_BANDEIRA: ReadonlySet<Forma> = new Set(["CREDITO", "DEBITO"]);

const hora = (iso: string) => new Date(iso).toLocaleTimeString("pt-BR", { timeZone: "America/Sao_Paulo", hour: "2-digit", minute: "2-digit" });
const ondeFoi = (c: ContaFechada) => ondeEsta({ mesa: c.mesa, cartao: c.cartao, numero: c.comanda });
const comParte = (onde: string, p: PagamentoDeContaFechada) => (p.parte !== null ? `${onde} · pessoa ${p.parte}` : onde);

export function PagamentosFechados({ identificando = false }: { identificando?: boolean }) {
  const [dados, setDados] = useState<ContasParaCorrigir | null>(null);
  const [conta, setConta] = useState<{ conta: ContaFechada; pagamentos: PagamentoDeContaFechada[] } | null>(null);
  const [aviso, setAviso] = useState<{ texto: string; tom: "success" | "warning" } | null>(null);
  const [escolhido, setEscolhido] = useState<PagamentoDeContaFechada | null>(null);
  const [autorizacao, setAutorizacao] = useState<PedidoDeAutorizacao | null>(null);
  const { erro, ocupado, rodar } = useAcao();

  async function carregar() {
    setConta(null);
    const resposta = await rodar(() => pdv.contasParaCorrigir());
    if (resposta) setDados(resposta);
  }

  async function abrir(escolhida: ContaFechada) {
    setAviso(null);
    const resposta = await rodar(() => pdv.pagamentosDaConta(escolhida.pedidoId));
    if (resposta) setConta({ conta: escolhida, pagamentos: resposta.pagamentos });
  }

  const onde = conta ? ondeFoi(conta.conta) : "";

  function pedirSenha(pagamento: PagamentoDeContaFechada, correcao: CorrecaoEscolhida) {
    // Um clientId por correção: errar a senha e tentar de novo não corrige duas vezes.
    const clientId = novoClientId();
    setEscolhido(null);
    setAutorizacao({
      titulo: "Autorizar correção de pagamento",
      resumo: `${comParte(onde, pagamento)} · ${reais(pagamento.valor)}: de ${ROTULO_FORMA[pagamento.forma]} para ${ROTULO_FORMA[correcao.forma]}. O total não muda.`,
      pedeMotivo: true, motivos: dados?.motivos ?? [],
      executar: async (aut, motivo, motivoId) => {
        try {
          const { aplicada } = await pdv.corrigirPagamento(pagamento.id, { clientId, ...correcao, motivo: motivo || undefined, motivoId, autorizacao: aut });
          if (conta) await abrir(conta.conta);
          setAviso(aplicada
            ? { texto: "Pagamento corrigido. A nota fiscal já emitida continua como foi enviada.", tom: "success" }
            : { texto: "Nada mudou: o caixa deste pagamento já foi entregue. O pedido ficou anotado para quem confere.", tom: "warning" });
          return null;
        } catch (e) {
          return mensagemDe(e);
        }
      },
    });
  }

  return (
    <section className="pdv-pagamentos-fechados" aria-label="Pagamentos das contas fechadas">
      <div className="pdv-acoes pdv-acoes-esquerda">
        <Button variant="secondary" leadingIcon={<Pencil size={14} aria-hidden />} disabled={ocupado} onClick={() => { setAviso(null); void carregar(); }}>
          {dados ? "Atualizar as contas fechadas" : "Corrigir um pagamento"}
        </Button>
        {dados && <Button variant="secondary" onClick={() => { setDados(null); setConta(null); setAviso(null); }}>Esconder</Button>}
      </div>
      {erro && <Alert tone="error">{erro}</Alert>}
      {aviso && <Alert tone={aviso.tom}>{aviso.texto}</Alert>}
      {dados && dados.contas.length === 0 && <p className="pdv-muted">Nenhuma conta fechada neste turno.</p>}
      {dados && dados.contas.length > 0 && !conta && (
        <div className="pdv-tabela-rolagem">
          <table className="pdv-tabela-trilha pdv-tabela-cupons">
            <caption>Qual conta?</caption>
            <thead>
              <tr><th scope="col">Hora</th><th scope="col">Onde</th><th scope="col">Total</th><th scope="col"><span className="sr-only">Ações</span></th></tr>
            </thead>
            <tbody>
              {dados.contas.map((c) => (
                <tr key={c.pedidoId}>
                  <td>{c.fechadaEm ? <time dateTime={c.fechadaEm}>{hora(c.fechadaEm)}</time> : <span className="pdv-muted">dividida</span>}</td>
                  <td>{ondeFoi(c)}</td>
                  <td>{reais(c.total)}</td>
                  <td className="pdv-cupom-acoes">
                    <Button size="sm" variant="secondary" disabled={ocupado} aria-label={`Ver os pagamentos de ${ondeFoi(c)}, ${reais(c.total)}`}
                      onClick={() => void abrir(c)}>Ver pagamentos</Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {dados && conta && (
        <div className="pdv-tabela-rolagem">
          <table className="pdv-tabela-trilha pdv-tabela-cupons">
            <caption>{onde} · {reais(conta.conta.total)}</caption>
            <thead>
              <tr><th scope="col">Forma</th><th scope="col">Valor</th><th scope="col">NSU</th><th scope="col"><span className="sr-only">Ações</span></th></tr>
            </thead>
            <tbody>
              {conta.pagamentos.map((p) => (
                <tr key={p.id}>
                  <td>
                    {ROTULO_FORMA[p.forma]}{p.maquininha && <small> · {p.maquininha}</small>}{p.parte !== null && <small> · pessoa {p.parte}</small>}
                    {!p.caixaAberto && <small> · caixa entregue</small>}
                  </td>
                  <td>{reais(p.valor)}</td>
                  <td>{p.nsu ?? <span className="pdv-muted">—</span>}</td>
                  <td className="pdv-cupom-acoes">
                    <Button size="sm" variant="secondary" disabled={ocupado} aria-label={`Corrigir ${ROTULO_FORMA[p.forma]} de ${reais(p.valor)}`}
                      onClick={() => { setAviso(null); setEscolhido(p); }}>Corrigir</Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <Button size="sm" variant="secondary" onClick={() => setConta(null)}>Escolher outra conta</Button>
        </div>
      )}
      {escolhido && <DialogoDeCorrecao key={escolhido.id} pagamento={escolhido} onde={comParte(onde, escolhido)} maquininhas={dados?.maquininhas ?? []}
        aoFechar={() => setEscolhido(null)} aoContinuar={(c) => pedirSenha(escolhido, c)} />}
      <PinDeSupervisor pedido={autorizacao} aoFechar={() => setAutorizacao(null)} oculto={identificando} />
    </section>
  );
}

type CorrecaoEscolhida = { forma: Forma; bandeiraCodigo?: string; maquininhaId?: string; nsu?: string; codigoAutorizacao?: string; descricaoOutro?: string };

function DialogoDeCorrecao({ pagamento, onde, maquininhas, aoFechar, aoContinuar }: {
  pagamento: PagamentoDeContaFechada; onde: string; maquininhas: ContasParaCorrigir["maquininhas"];
  aoFechar: () => void; aoContinuar: (correcao: CorrecaoEscolhida) => void;
}) {
  const [forma, setForma] = useState<Forma>(pagamento.forma);
  const [bandeira, setBandeira] = useState(pagamento.bandeiraCodigo ?? "");
  const [descricao, setDescricao] = useState(pagamento.descricaoOutro ?? "");
  const [erro, setErro] = useState<string | null>(null);
  const maquina = useMaquininha(maquininhas, { maquininhaId: pagamento.maquininhaId, nsu: pagamento.nsu, autorizacao: pagamento.autorizacao });

  function continuar() {
    if (forma === "OUTRO" && descricao.trim().length < 2) return setErro("Descreva a forma de pagamento.");
    const detalhes = maquina.detalhes(forma);
    if ("erro" in detalhes) return setErro(detalhes.erro);
    const { maquininhaId, nsu, autorizacao: codigoAutorizacao } = detalhes;
    aoContinuar({
      forma, maquininhaId, nsu, codigoAutorizacao,
      bandeiraCodigo: COM_BANDEIRA.has(forma) ? bandeira || undefined : undefined,
      descricaoOutro: forma === "OUTRO" ? descricao.trim() || undefined : undefined,
    });
  }

  return (
    <Dialog open onOpenChange={(abrir) => !abrir && aoFechar()} title="Corrigir pagamento"
      description={`${onde} · ${reais(pagamento.valor)} registrado como ${ROTULO_FORMA[pagamento.forma]}.`} size="sm">
      <form className="pdv-form" onSubmit={(e) => { e.preventDefault(); continuar(); }}>
        <Select label="Forma certa" value={forma} onChange={(e) => { setForma(e.target.value as Forma); setErro(null); }}
          options={FORMAS.map((f) => ({ value: f, label: ROTULO_FORMA[f] }))} />
        {COM_BANDEIRA.has(forma) && (
          <Select label="Bandeira" value={bandeira} onChange={(e) => setBandeira(e.target.value)}
            options={[{ value: "", label: "Não informar" }, ...BANDEIRAS.map(([codigo, rotulo]) => ({ value: codigo, label: rotulo }))]} />
        )}
        {forma === "OUTRO" && <TextField label="Descrição" value={descricao} maxLength={60} onChange={(e) => setDescricao(e.target.value)} />}
        <CamposDaMaquininha forma={forma} maquina={maquina} />
        {erro && <Alert tone="error">{erro}</Alert>}
        <div className="pdv-acoes">
          <Button variant="secondary" type="button" onClick={aoFechar}>Cancelar</Button>
          <Button type="submit">Continuar com a senha</Button>
        </div>
      </form>
    </Dialog>
  );
}
