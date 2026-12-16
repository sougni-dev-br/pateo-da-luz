// Tela inicial do aparelho: a marca de um lado e, do outro, as rotinas. Escolher uma pede o nome e a senha.
import { Armchair, ChartColumn, ClipboardList, Clock, FileText, History, Lock, Receipt, RefreshCw, ShoppingBag, Wallet, type LucideIcon } from "lucide-react";

import { MODOS_PADRAO, type EuDoAparelho, type EuNoPdv, type ModosDeVenda } from "../../api/pdv";
import { Aviso, Botao } from "../../ui";
import { PrimeiroAcesso } from "./GradeDeIdentificacao";
import { podeNoPdv } from "./useEuNoPdv";
import "./entrada.css";

export type RotinaDeVenda = "mesa" | "balcao" | "caixa" | "cupons";
export type RotinaDeGestao = "fechar" | "turno" | "cadastros" | "fiscal" | "rastreabilidade" | "relatorios";
export type Rotina = RotinaDeVenda | RotinaDeGestao;

type Definicao = { rotulo: string; icone: LucideIcon };

export const ROTINAS: Record<Rotina, Definicao> = {
  mesa: { rotulo: "Mesa", icone: Armchair },
  balcao: { rotulo: "Balcão", icone: ShoppingBag },
  caixa: { rotulo: "Caixa", icone: Wallet },
  cupons: { rotulo: "Cupons", icone: Receipt },
  turno: { rotulo: "Turno", icone: Clock },
  fechar: { rotulo: "Fechar caixa", icone: Lock },
  cadastros: { rotulo: "Cadastros", icone: ClipboardList },
  fiscal: { rotulo: "Fiscal", icone: FileText },
  rastreabilidade: { rotulo: "Rastreabilidade", icone: History },
  relatorios: { rotulo: "Relatórios", icone: ChartColumn },
};

/** A venda fica em destaque no bloco "agora"; os outros grupos ficam ao lado. */
const GRUPOS: { titulo: string; rotinas: Rotina[] }[] = [
  { titulo: "Caixa e turno", rotinas: ["caixa", "cupons", "fechar", "turno"] },
  { titulo: "Gestão", rotinas: ["cadastros", "fiscal", "rastreabilidade", "relatorios"] },
];
const VENDA: Rotina[] = ["mesa", "balcao"];
/** Só existem com o turno aberto: com o caixa fechado somem, e o bloco "agora" diz o porquê. */
const DEPENDEM_DO_TURNO: Rotina[] = ["caixa", "cupons", "rastreabilidade"];

const DE_VENDA: Rotina[] = ["mesa", "balcao", "caixa", "cupons"];
export const eDeVenda = (rotina: Rotina): rotina is RotinaDeVenda => DE_VENDA.includes(rotina);

/** O que a pessoa precisa para entrar numa rotina de venda. A gestão só lista quem administra os cadastros. */
export const podeEntrar = (rotina: RotinaDeVenda, eu: EuNoPdv) =>
  podeNoPdv(eu, rotina === "mesa" || rotina === "balcao" ? "pdv" : "pdv-turno", "view");

/** Quem entra com a senha nesta rotina. */
export const gestoresDaRotina = (gestores: EuDoAparelho["gestores"], rotina: RotinaDeGestao) =>
  gestores.filter((g) => (rotina === "fechar" ? true : rotina === "relatorios" ? g.relatorios : g.cadastros !== false));

/** "Mesa", "Comanda" ou as duas no mesmo teclado. */
const rotuloDaMesa = (m: ModosDeVenda) => (m.usaMesas && m.usaComandas ? "Mesa e comanda" : m.usaComandas ? "Comanda" : "Mesa");
const naCasa = (rotina: Rotina, m: ModosDeVenda) =>
  rotina === "mesa" ? m.usaMesas || m.usaComandas : rotina === "balcao" ? m.usaBalcao : true;

export function MenuDoAparelho({ eu, aviso, aoEscolher, aoAtualizar }: {
  eu: EuDoAparelho;
  /** Por que a última escolha não entrou (aparelho pessoal já identificado). */
  aviso?: string | null;
  aoEscolher: (rotina: Rotina) => void;
  aoAtualizar: () => void;
}) {
  const vendendo = eu.turnoAberto && !eu.ocupado;
  const temGestor = gestoresDaRotina(eu.gestores, "turno").length > 0;
  // Com a regra aberta, quem a loja deixou abrir também abre o turno (sem entrar na gestão).
  const regra = eu.quemAbreOTurno ?? "GESTOR";
  const textoDeAbrir = !(temGestor || (regra !== "GESTOR" && (eu.abridores?.length ?? 0) > 0)) ? "Ninguém com senha de gestão está cadastrado. Peça ao gestor para abrir o turno."
    : regra === "GESTOR" ? "O gerente confirma com a senha dele. Venda, Caixa, Cupons e Rastreabilidade liberam quando o turno abrir."
    : regra === "ATENDENTE" ? "Quem tem a permissão de abrir o caixa digita nome e senha. Venda, Caixa, Cupons e Rastreabilidade liberam quando o turno abrir."
    : "Quem tem a permissão de abrir o caixa digita nome e senha; o gestor confirma o fundo de troco depois. Venda, Caixa, Cupons e Rastreabilidade liberam quando o turno abrir.";
  const alguemAbre = temGestor || ((eu.quemAbreOTurno ?? "GESTOR") !== "GESTOR" && (eu.abridores?.length ?? 0) > 0);
  const modos = eu.modos ?? MODOS_PADRAO;
  // Sem turno não há venda, cupons nem rastreabilidade (a tela dela é a do turno); sem gestor com senha, ninguém entra na gestão.
  const disponivel = (rotina: Rotina) =>
    eDeVenda(rotina) ? vendendo : rotina === "fechar" ? true : gestoresDaRotina(eu.gestores, rotina).length > 0 && (rotina !== "rastreabilidade" || eu.turnoAberto);
  /** Por que o botão está apagado; nunca fica apagado sem dizer. */
  const motivo = (rotina: Rotina) => {
    if (disponivel(rotina)) return null;
    if (eDeVenda(rotina)) return eu.ocupado ? "Terminal ocupado" : "Abra o turno";
    return rotina === "rastreabilidade" && !eu.turnoAberto ? "Abra o turno" : "Nenhum gestor com acesso";
  };

  const primeiroAcesso = <PrimeiroAcesso pessoas={eu.pessoas.filter((p) => p.cadastrarSenha)} aoCadastrar={aoAtualizar} />;
  const venda = VENDA.filter((rotina) => naCasa(rotina, modos));
  const titulo = eu.ocupado ? "Terminal ocupado" : eu.turnoAberto ? "Caixa aberto" : "Caixa fechado";

  return (
    <div className="sh-menu">
      {aviso && <div className="sh-menu__aviso"><Aviso tom="erro" titulo={aviso} /></div>}
      <div className="sh-menu__esquerda">
      <section className={`sh-menu__agora${vendendo ? " sh-menu__agora--aberto" : ""}`} aria-labelledby="sh-menu-agora">
        <div className="sh-menu__agora-topo">
          <h1 id="sh-menu-agora" className="sh-disp sh-menu__titulo">{titulo}</h1>
          <Botao variante="fantasma" icone={<RefreshCw size={18} aria-hidden />} onClick={aoAtualizar}>Atualizar</Botao>
        </div>
        {eu.ocupado && <Aviso tom="aviso" titulo={eu.ocupado} />}
        {!eu.turnoAberto && !eu.ocupado && (
          <>
            <button type="button" className="sh-menu__principal" disabled={!alguemAbre} onClick={() => aoEscolher("turno")}>
              <Clock size={32} aria-hidden />
              <span>Abrir turno</span>
            </button>
            <p className="sh-menu__explica">
              {textoDeAbrir}
            </p>
          </>
        )}
        {vendendo && (
          <div role="region" aria-label="Venda" className={`sh-menu__venda sh-menu__venda--${venda.length}`}>
            {venda.map((rotina) => {
              const { icone: IconeDaRotina } = ROTINAS[rotina];
              return (
                <button key={rotina} type="button" className="sh-menu__venda-botao" onClick={() => aoEscolher(rotina)}>
                  <IconeDaRotina size={36} aria-hidden />
                  <span>{rotina === "mesa" ? rotuloDaMesa(modos) : ROTINAS[rotina].rotulo}</span>
                </button>
              );
            })}
          </div>
        )}
      </section>
      {/* Loja parada: o primeiro acesso vem logo abaixo do aviso de caixa fechado. */}
      {!vendendo && <div className="sh-menu__primeiro">{primeiroAcesso}</div>}
      </div>
      <div className="sh-menu__resto">
        {GRUPOS.map((grupo) => {
          // Com o caixa fechado, o turno é o botão grande ao lado: não se repete na lista.
          // Fechar caixa existe enquanto houver turno vendendo ou esperando conferência.
          const haOQueFechar = (eu.turnoAberto || Boolean(eu.turnoEmConferencia)) && (eu.fechadores?.length ?? 0) > 0;
          const rotinas = grupo.rotinas.filter((rotina) => naCasa(rotina, modos) && (rotina === "fechar" ? haOQueFechar : eu.turnoAberto || (!DEPENDEM_DO_TURNO.includes(rotina) && rotina !== "turno")));
          if (rotinas.length === 0) return null;
          return (
            <section key={grupo.titulo} aria-label={grupo.titulo}>
              <h2 className="sh-menu__grupo">{grupo.titulo}</h2>
              <div className="sh-menu__grade">
                {rotinas.map((rotina) => {
                  const { icone: IconeDaRotina, rotulo } = ROTINAS[rotina];
                  const porque = motivo(rotina);
                  return (
                    <button key={rotina} type="button" className="sh-menu__rotina" disabled={Boolean(porque)} aria-label={rotulo}
                      aria-describedby={porque ? `sh-motivo-${rotina}` : undefined} onClick={() => aoEscolher(rotina)}>
                      <span className="sh-menu__rotina-icone"><IconeDaRotina size={24} aria-hidden /></span>
                      <span className="sh-menu__rotina-texto">
                        <span>{rotulo}</span>
                        {porque && <small id={`sh-motivo-${rotina}`}>{porque}</small>}
                      </span>
                    </button>
                  );
                })}
              </div>
            </section>
          );
        })}
      </div>
      {vendendo && <div className="sh-menu__primeiro sh-menu__primeiro--base">{primeiroAcesso}</div>}
    </div>
  );
}
