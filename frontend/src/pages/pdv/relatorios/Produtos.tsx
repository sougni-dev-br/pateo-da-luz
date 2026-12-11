// Tela de Produtos (desenho aprovado em docs/design/shine-pdv/relatorios). Valores e partes vêm prontos do servidor.
import { type ReactNode, useState } from "react";

import { type FiltroDeVendas, type ProdutosDoPdv, produtosDoPeriodo, type ProdutoVendido } from "../../../api/pdvRelatorios";
import { reais } from "../../../lib/dinheiro";
import { Botao } from "../../../ui";
import { Barra, Cartao, dinheiro, plural } from "./CartoesDoPainel";
import { Casca } from "./Casca";
import { curto, Escondidos, Filtros, limpo, Segmentos } from "./Filtros";
import { useRelatorio } from "./useRelatorio";

const NO_TOPO = 10;
const NA_LISTA = 6;
const NOS_PARADOS = 5;

const emNumero = (q: string) => Number(q).toLocaleString("pt-BR", { maximumFractionDigits: 3 });
const quantidade = (p: { quantidade: string; unidade: ProdutoVendido["unidade"] }) =>
  p.unidade === "PESSOA" ? plural(Number(p.quantidade), "pessoa", "pessoas") : `${emNumero(p.quantidade)} ${p.unidade === "KG" ? "kg" : "un"}`;
const porCento = (parte: number | null) => (parte === null ? null : `${(parte * 100).toLocaleString("pt-BR", { maximumFractionDigits: parte < 0.01 ? 1 : 0 })}%`);
const semAcento = (t: string) => t.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

function Top({ dados }: { dados: ProdutosDoPdv }) {
  const [porQuantidade, setPorQuantidade] = useState(false);
  const pelaQuantidade = porQuantidade || dados.valoresOcultos;
  const ordenados = pelaQuantidade ? [...dados.produtos].sort((a, b) => Number(b.quantidade) - Number(a.quantidade)) : dados.produtos;
  const medida = (p: ProdutoVendido) => Number(pelaQuantidade ? p.quantidade : p.valor);
  const topo = ordenados.slice(0, NO_TOPO);
  const maior = Math.max(...topo.map(medida));
  return (
    <Cartao titulo="Top 10">
      {!dados.valoresOcultos && (
        <Segmentos nome="Ordenar o Top 10" opcoes={[{ valor: false, rotulo: "Por valor" }, { valor: true, rotulo: "Por quantidade" }]} atual={porQuantidade} aoEscolher={(v) => setPorQuantidade(v === true)} />
      )}
      {topo.length === 0 && <p className="sh-painel__nota">Nada vendido neste período.</p>}
      <ol className="sh-painel__serie">
        {topo.map((p, i) => (
          <li key={`${p.id}|${p.unidade}`}>
            <Barra rotulo={`${i + 1}. ${p.nome}`} valor={pelaQuantidade ? quantidade(p) : dinheiro(p.valor)} parte={maior > 0 ? medida(p) / maior : null} />
            <p className="sh-painel__nota">{pelaQuantidade ? (p.valor === null ? p.grupo : `${reais(p.valor)} · ${p.grupo}`) : `${quantidade(p)} · ${p.grupo}`}</p>
          </li>
        ))}
      </ol>
    </Cartao>
  );
}

function Grupos({ dados }: { dados: ProdutosDoPdv }) {
  const maior = Math.max(0, ...dados.grupos.map((g) => g.parte ?? 0));
  return (
    <Cartao titulo="Por grupo">
      <p className="sh-painel__nota">Toque no grupo para ver os produtos. Vale o grupo que o produto tinha na hora da venda.</p>
      {dados.grupos.length === 0 && <p className="sh-painel__nota">Nada vendido neste período.</p>}
      {dados.grupos.map((g) => (
        <details key={g.id} className="sh-painel__grupo">
          <summary>
            <Barra rotulo={g.nome} valor={dinheiro(g.valor)} parte={g.parte !== null && maior > 0 ? g.parte / maior : null} />
            <p className="sh-painel__nota">{[porCento(g.parte) && `${porCento(g.parte)} das vendas`, plural(g.produtos.length, "produto", "produtos")].filter(Boolean).join(" · ")}</p>
          </summary>
          {g.produtos.map((p) => (
            <div key={`${p.id}|${p.unidade}`} className="sh-painel__linha"><span>{p.nome} · {quantidade(p)}</span><strong>{dinheiro(p.valor)}</strong></div>
          ))}
        </details>
      ))}
    </Cartao>
  );
}

function Todos({ dados }: { dados: ProdutosDoPdv }) {
  const [busca, setBusca] = useState("");
  const [tudo, setTudo] = useState(false);
  const achados = dados.produtos.filter((p) => semAcento(p.nome).includes(semAcento(busca.trim())));
  const visiveis = tudo || busca.trim() ? achados : achados.slice(0, NA_LISTA);
  return (
    <Cartao titulo="Todos os produtos">
      <p className="sh-painel__nota">{plural(dados.produtos.length, "vendido", "vendidos")} no período{dados.total !== null && ` · ${reais(dados.total)}`}</p>
      <input className="sh-painel__busca" type="search" aria-label="Procurar produto" placeholder="Procurar produto" value={busca} onChange={(e) => setBusca(e.target.value)} />
      {busca.trim() !== "" && achados.length === 0 && <p className="sh-painel__nota">Nenhum produto com esse nome foi vendido no período.</p>}
      <ul className="sh-painel__serie">
        {visiveis.map((p) => (
          <li key={`${p.id}|${p.unidade}`}>
            <div className="sh-painel__linha"><span>{p.nome}</span><strong>{dinheiro(p.valor)}</strong></div>
            <p className="sh-painel__nota">{[quantidade(p), p.grupo, porCento(p.parte)].filter(Boolean).join(" · ")}</p>
          </li>
        ))}
      </ul>
      {!busca.trim() && achados.length > NA_LISTA && <Botao variante="secundario" onClick={() => setTudo(!tudo)}>{tudo ? "Mostrar menos" : `Mostrar os ${achados.length}`}</Botao>}
    </Cartao>
  );
}

function QuaseNaoVendem({ dados }: { dados: ProdutosDoPdv }) {
  const [tudo, setTudo] = useState(false);
  const { desde, produtos } = dados.quaseNaoVendem;
  return (
    <Cartao titulo="Quase não vendem">
      <p className="sh-painel__nota">Até 3 unidades desde {curto(desde)} (30 dias), contando produto ativo sem nenhuma venda. Não muda com o período escolhido acima.</p>
      {produtos.length === 0 && <p className="sh-painel__nota">Todos os produtos ativos venderam mais que isso.</p>}
      <ul className="sh-painel__serie">
        {(tudo ? produtos : produtos.slice(0, NOS_PARADOS)).map((p) => (
          <li key={p.id}>
            <div className="sh-painel__linha">
              <span>{p.nome}{p.novo && <em className="sh-painel__selo">novo</em>}</span>
              <strong>{Number(p.quantidade) === 0 ? "nenhuma venda" : quantidade(p)}</strong>
            </div>
            <p className="sh-painel__nota">{p.grupo}</p>
          </li>
        ))}
      </ul>
      {produtos.length > NOS_PARADOS && <Botao variante="secundario" onClick={() => setTudo(!tudo)}>{tudo ? "Mostrar menos" : `Mostrar os ${produtos.length}`}</Botao>}
    </Cartao>
  );
}

export function Produtos({ aoVoltar, abas }: { aoVoltar: () => void; abas?: ReactNode }) {
  const [filtro, setFiltro] = useState<FiltroDeVendas>({});
  const { dados, lidoAs, erro, carregar } = useRelatorio(produtosDoPeriodo, filtro);
  const mudar = (novo: FiltroDeVendas) => setFiltro(limpo(novo));
  return (
    <Casca
      titulo="Produtos" aoVoltar={aoVoltar} abas={abas} loja={dados?.loja} lidoAs={lidoAs} turnoAberto={dados?.turnoAberto}
      erro={erro} carregando={!dados} aoTentar={() => void carregar()}
    >
      <Filtros filtro={filtro} dados={dados} aoMudar={mudar} />
      {dados && (
        <>
          {dados.valoresOcultos && (
            <Escondidos dados={dados} texto="Há caixa aberto neste período. As quantidades continuam à vista, e o Top 10 fica por quantidade." aoVerAte={(ate) => mudar({ ...filtro, de: dados.periodo.de, ate })} />
          )}
          <div className="sh-painel__duas"><Top dados={dados} /><Grupos dados={dados} /></div>
          <div className="sh-painel__duas"><Todos dados={dados} /><QuaseNaoVendem dados={dados} /></div>
        </>
      )}
    </Casca>
  );
}
