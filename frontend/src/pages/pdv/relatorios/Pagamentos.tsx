// Tela de Pagamentos (desenho aprovado em docs/design/shine-pdv/relatorios): para conferir com a maquininha e o banco.
import { type ReactNode, useState } from "react";

import { ROTULO_FORMA, type Forma } from "../../../api/pdv";
import { type FiltroDePagamentos, pagamentosDoPeriodo, type PagamentoDoRelatorio, type PagamentosDoPdv, planilhaDePagamentos } from "../../../api/pdvRelatorios";
import { reais } from "../../../lib/dinheiro";
import { Aviso, Botao } from "../../../ui";
import { mensagemDe } from "../useAcao";
import { Cartao, dinheiro, plural } from "./CartoesDoPainel";
import { Casca } from "./Casca";
import { dataEHora, Escondidos, Filtros, jaPassou, limpo } from "./Filtros";
import { useRelatorio } from "./useRelatorio";

const POR_PAGINA = 50;
const FORMAS: Forma[] = ["DINHEIRO", "CREDITO", "DEBITO", "VALE_ALIMENTACAO", "VALE_REFEICAO", "PIX_ESTATICO", "OUTRO"];

function Totais({ dados }: { dados: PagamentosDoPdv }) {
  return (
    <Cartao titulo="Totais para conferir">
      <p className="sh-painel__nota">Por forma, credenciadora e bandeira, como vem no extrato da maquininha. Dinheiro já sem o troco.</p>
      {dados.totais.length === 0 && <p className="sh-painel__nota">Nenhum pagamento nas vendas deste período.</p>}
      <div>
        {dados.totais.map((t) => (
          <div key={t.forma}>
            <div className="sh-painel__linha"><span>{ROTULO_FORMA[t.forma]}</span><strong>{reais(t.valor)}</strong></div>
            {t.partes.map((p) => <div key={p.rotulo} className="sh-painel__linha sh-painel__sub"><span>{p.rotulo}</span><strong>{reais(p.valor)}</strong></div>)}
          </div>
        ))}
        <div className="sh-painel__linha sh-painel__total"><span>Total (fecha com o total cobrado de Vendas)</span><strong>{dinheiro(dados.total)}</strong></div>
      </div>
    </Cartao>
  );
}

function Fora({ dados }: { dados: PagamentosDoPdv }) {
  const fora = dados.foraDasVendas;
  if (!fora) return null;
  const linha = (titulo: string, { valor, quantos }: { valor: string; quantos: number }, nota = "") => (
    <div className="sh-painel__registro">
      <div className="sh-painel__linha"><span>{titulo}</span><strong>{reais(valor)}</strong></div>
      <p className="sh-painel__nota">{plural(quantos, "pagamento", "pagamentos")}{quantos > 0 && nota}</p>
    </div>
  );
  return (
    <Cartao titulo="Fora das vendas">
      <p className="sh-painel__nota">Não entram no total, mas podem aparecer no caixa ou na maquininha.</p>
      {linha("Recebido em conta cancelada", fora.contaCancelada, " · o caixa já tinha sido entregue")}
      {linha("Contas ainda em aberto", fora.emAberto)}
    </Cartao>
  );
}

function Registro({ p }: { p: PagamentoDoRelatorio }) {
  const cartao = [p.bandeira, p.credenciadora, p.maquininha].filter(Boolean).join(" · ");
  const codigos = [p.nsu && `NSU ${p.nsu}`, p.autorizacao && `autorização ${p.autorizacao}`].filter(Boolean).join(" · ");
  return (
    <li>
      <div className="sh-painel__linha">
        <span>
          {dataEHora(p.em)} · {p.conta} · {ROTULO_FORMA[p.forma]}
          {p.semNsu && <em className="sh-painel__selo">sem NSU</em>}
          {p.estornado && <em className="sh-painel__selo">estornado</em>}
          {p.contaCancelada && !p.estornado && <em className="sh-painel__selo">conta cancelada</em>}
          {p.emAberto && !p.estornado && <em className="sh-painel__selo">conta em aberto</em>}
        </span>
        <strong className={p.estornado ? "sh-painel__riscado" : undefined}>{reais(p.valor)}</strong>
      </div>
      {cartao && <p className="sh-painel__nota">{cartao}</p>}
      {codigos && <p className="sh-painel__nota">{codigos}</p>}
      {!p.estornado && Number(p.troco) > 0 && <p className="sh-painel__nota">{reais(p.recebido)} recebidos, {reais(p.troco)} de troco</p>}
      {p.estorno && <p className="sh-painel__nota">Estornado em {dataEHora(p.estorno.em)} por {p.estorno.quem}: {p.estorno.motivo}</p>}
      <p className="sh-painel__nota">{p.turno}º turno · {p.caixa} · recebido por {p.quem}</p>
    </li>
  );
}

function baixar(nome: string, conteudo: string) {
  const url = URL.createObjectURL(new Blob([conteudo], { type: "text/csv;charset=utf-8" }));
  const link = Object.assign(document.createElement("a"), { href: url, download: nome });
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function Lista({ dados, filtro, aoMudar }: { dados: PagamentosDoPdv; filtro: FiltroDePagamentos; aoMudar: (f: FiltroDePagamentos) => void }) {
  const [busca, setBusca] = useState(filtro.busca ?? "");
  const [erro, setErro] = useState<string | null>(null);
  const [baixando, setBaixando] = useState(false);
  const planilha = async () => {
    setBaixando(true);
    setErro(null);
    try {
      const { arquivo, conteudo } = await planilhaDePagamentos(filtro);
      baixar(arquivo, conteudo);
    } catch (e) {
      setErro(mensagemDe(e));
    } finally {
      setBaixando(false);
    }
  };
  return (
    <Cartao titulo="Cada pagamento">
      <p className="sh-painel__nota">{plural(dados.quantos, "pagamento", "pagamentos")}, {plural(dados.estornados, "estornado", "estornados")}. A hora é a do registro no PDV, não a da maquininha.</p>
      <label className="sh-painel__escolha">Forma
        <select value={filtro.forma ?? ""} onChange={(e) => aoMudar({ ...filtro, forma: (e.target.value || undefined) as Forma | undefined, limite: undefined })}>
          <option value="">Todas</option>
          {FORMAS.map((f) => <option key={f} value={f}>{ROTULO_FORMA[f]}</option>)}
        </select>
      </label>
      <form role="search" className="sh-painel__procura" onSubmit={(e) => { e.preventDefault(); aoMudar({ ...filtro, busca: busca.trim() || undefined, limite: undefined }); }}>
        <input className="sh-painel__busca" type="search" maxLength={40} aria-label="Procurar por NSU, autorização ou conta" placeholder="NSU, autorização ou conta" value={busca}
          onChange={(e) => { setBusca(e.target.value); if (!e.target.value && filtro.busca) aoMudar({ ...filtro, busca: undefined }); }} />
        <Botao variante="secundario" type="submit">Procurar</Botao>
      </form>
      {dados.pagamentos.length === 0 && <p className="sh-painel__nota">Nenhum pagamento encontrado.</p>}
      <ul className="sh-painel__serie">{dados.pagamentos.map((p) => <Registro key={p.id} p={p} />)}</ul>
      {dados.quantos > dados.pagamentos.length && <Botao variante="secundario" onClick={() => aoMudar({ ...filtro, limite: dados.pagamentos.length + POR_PAGINA })}>Mostrar mais ({dados.quantos - dados.pagamentos.length})</Botao>}
      {erro && <Aviso tom="erro" titulo={erro} />}
      <Botao variante="secundario" disabled={baixando || dados.quantos === 0} onClick={() => void planilha()}>Baixar planilha (CSV)</Botao>
      <p className="sh-painel__nota">Cada download fica registrado.</p>
    </Cartao>
  );
}

export function Pagamentos({ aoVoltar, abas }: { aoVoltar: () => void; abas?: ReactNode }) {
  const [filtro, setFiltro] = useState<FiltroDePagamentos>({});
  const { dados, lidoAs, erro, carregar } = useRelatorio(pagamentosDoPeriodo, filtro, jaPassou);
  const mudar = (novo: FiltroDePagamentos) => setFiltro(limpo(novo));
  return (
    <Casca
      titulo="Pagamentos" aoVoltar={aoVoltar} abas={abas} loja={dados?.loja} lidoAs={lidoAs} turnoAberto={dados?.turnoAberto}
      erro={erro} carregando={!dados} aoTentar={() => void carregar()}
    >
      <Filtros filtro={filtro} dados={dados} aoMudar={(f) => mudar({ ...f, limite: undefined })} />
      {dados && (dados.valoresOcultos ? (
        <Escondidos dados={dados} texto="Há caixa aberto neste período. Os pagamentos aparecem para quem confere caixa e, para os demais, depois que o caixa for entregue." aoVerAte={(ate) => mudar({ ...filtro, de: dados.periodo.de, ate })} />
      ) : (
        <>
          <div className="sh-painel__duas"><Totais dados={dados} /><Fora dados={dados} /></div>
          <Lista dados={dados} filtro={filtro} aoMudar={mudar} />
        </>
      ))}
    </Casca>
  );
}
