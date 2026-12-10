// Telas 2 e 3 do Shine PDV: o começo do aparelho, com o caixa aberto ou fechado.
import { RefreshCw, SlidersHorizontal, Wallet } from "lucide-react";
import { type ReactNode } from "react";

import { type EuDoAparelho } from "../../api/pdv";
import { Aviso, BarraTopo, Botao, BotaoDoTopo } from "../../ui";
import { PrimeiroAcesso } from "./GradeDeIdentificacao";
import { AvisoDaLoja, ChipsDaLoja, useSituacaoDaLoja } from "./SituacaoDaLoja";
import "./entrada.css";

export function InicioDoAparelho({ eu, aoAbrirGestao, children }: { eu: EuDoAparelho; aoAbrirGestao: () => void; children: ReactNode }) {
  const situacao = useSituacaoDaLoja();
  const caixa = eu.turnoAberto ? "Caixa aberto" : "Caixa fechado";
  return (
    <main className="sh sh-inicio">
      <BarraTopo
        titulo={situacao?.restaurante ?? eu.terminal.nome}
        subtitulo={situacao?.restaurante ? `${eu.terminal.nome} · ${caixa}` : caixa}
        chips={<ChipsDaLoja situacao={situacao} />}
        acoes={eu.gestores.length > 0 && <BotaoDoTopo rotulo="Gestão" texto="Gestão" icone={<SlidersHorizontal size={22} aria-hidden />} aoClicar={aoAbrirGestao} />}
      />
      <AvisoDaLoja situacao={situacao} />
      {children}
    </main>
  );
}

/** Caixa fechado, ou terminal ocupado por outra pessoa (`eu.ocupado`). */
export function CaixaIndisponivel({ eu, aoAbrirCaixa, aoAtualizar }: { eu: EuDoAparelho; aoAbrirCaixa: () => void; aoAtualizar: () => void }) {
  const podeAbrir = !eu.ocupado && eu.gestores.length > 0;
  return (
    <>
    <section className="sh-fechado">
      <span className="sh-fechado__icone" aria-hidden><Wallet size={36} /></span>
      <h1 className="sh-disp sh-titulo">{eu.ocupado ? "Terminal ocupado" : "Caixa fechado"}</h1>
      {eu.ocupado
        ? <Aviso tom="aviso" titulo={eu.ocupado} />
        : <p>{podeAbrir ? "Abra o turno para voltar a vender." : "O caixa ainda não foi aberto. Peça ao gestor para abrir o turno."}</p>}
      <div className="sh-fechado__acoes">
        {podeAbrir && (
          <>
            <Botao tamanho="xg" cheio icone={<Wallet size={24} aria-hidden />} onClick={aoAbrirCaixa}>Abrir caixa</Botao>
            <p className="sh-fechado__nota">O gerente confirma com a senha dele.</p>
          </>
        )}
        <Botao variante="secundario" cheio icone={<RefreshCw size={20} aria-hidden />} onClick={aoAtualizar}>Atualizar</Botao>
      </div>
    </section>
    <PrimeiroAcesso pessoas={eu.pessoas.filter((p) => p.cadastrarSenha)} aoCadastrar={aoAtualizar} />
    </>
  );
}
