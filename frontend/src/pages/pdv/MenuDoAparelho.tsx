// Tela inicial do aparelho: a marca de um lado e, do outro, as rotinas. Escolher uma pede o nome e a senha.
import { Armchair, ChartColumn, ClipboardList, Clock, FileText, History, Receipt, RefreshCw, ShoppingBag, Wallet, type LucideIcon } from "lucide-react";

import { MODOS_PADRAO, type EuDoAparelho, type EuNoPdv, type ModosDeVenda } from "../../api/pdv";
import { Aviso, Botao, Logotipo } from "../../ui";
import { PrimeiroAcesso } from "./GradeDeIdentificacao";
import { podeNoPdv } from "./useEuNoPdv";
import "./entrada.css";

export type RotinaDeVenda = "mesa" | "balcao" | "caixa" | "cupons";
export type RotinaDeGestao = "turno" | "cadastros" | "fiscal" | "rastreabilidade" | "relatorios";
export type Rotina = RotinaDeVenda | RotinaDeGestao;

type Definicao = { rotulo: string; icone: LucideIcon };

export const ROTINAS: Record<Rotina, Definicao> = {
  mesa: { rotulo: "Mesa", icone: Armchair },
  balcao: { rotulo: "Balcão", icone: ShoppingBag },
  caixa: { rotulo: "Caixa", icone: Wallet },
  cupons: { rotulo: "Cupons", icone: Receipt },
  turno: { rotulo: "Turno", icone: Clock },
  cadastros: { rotulo: "Cadastros", icone: ClipboardList },
  fiscal: { rotulo: "Fiscal", icone: FileText },
  rastreabilidade: { rotulo: "Rastreabilidade", icone: History },
  relatorios: { rotulo: "Relatórios", icone: ChartColumn },
};

const GRUPOS: { titulo: string; rotinas: Rotina[] }[] = [
  { titulo: "Venda", rotinas: ["mesa", "balcao"] },
  { titulo: "Caixa e turno", rotinas: ["caixa", "cupons", "turno"] },
  { titulo: "Gestão", rotinas: ["cadastros", "fiscal", "rastreabilidade", "relatorios"] },
];

const DE_VENDA: Rotina[] = ["mesa", "balcao", "caixa", "cupons"];
export const eDeVenda = (rotina: Rotina): rotina is RotinaDeVenda => DE_VENDA.includes(rotina);

/** O que a pessoa precisa para entrar numa rotina de venda. A gestão só lista quem administra os cadastros. */
export const podeEntrar = (rotina: RotinaDeVenda, eu: EuNoPdv) =>
  podeNoPdv(eu, rotina === "mesa" || rotina === "balcao" ? "pdv" : "pdv-turno", "view");

/** Quem entra com a senha nesta rotina. */
export const gestoresDaRotina = (gestores: EuDoAparelho["gestores"], rotina: RotinaDeGestao) =>
  gestores.filter((g) => (rotina === "relatorios" ? g.relatorios : g.cadastros !== false));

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
  const modos = eu.modos ?? MODOS_PADRAO;
  // Sem turno não há venda, cupons nem rastreabilidade (a tela dela é a do turno); sem gestor com senha, ninguém entra na gestão.
  const disponivel = (rotina: Rotina) =>
    eDeVenda(rotina) ? vendendo : gestoresDaRotina(eu.gestores, rotina).length > 0 && (rotina !== "rastreabilidade" || eu.turnoAberto);

  const primeiroAcesso = <PrimeiroAcesso pessoas={eu.pessoas.filter((p) => p.cadastrarSenha)} aoCadastrar={aoAtualizar} />;

  return (
    <div className="sh-menu">
      <div className="sh-menu__marca"><Logotipo tamanho={72} /></div>
      <div className="sh-menu__rotinas">
        {aviso && <Aviso tom="erro" titulo={aviso} />}
        {!vendendo && (
          <section className="sh-menu__fechado">
            <h1 className="sh-disp sh-titulo">{eu.ocupado ? "Terminal ocupado" : "Caixa fechado"}</h1>
            {eu.ocupado
              ? <Aviso tom="aviso" titulo={eu.ocupado} />
              : <p>{temGestor ? "Toque em Turno para abrir o caixa. O gerente confirma com a senha dele." : "O caixa ainda não foi aberto. Peça ao gestor para abrir o turno."}</p>}
            <Botao variante="secundario" icone={<RefreshCw size={20} aria-hidden />} onClick={aoAtualizar}>Atualizar</Botao>
          </section>
        )}
        {!vendendo && primeiroAcesso}
        {GRUPOS.map((grupo) => (
          <section key={grupo.titulo} aria-label={grupo.titulo}>
            <h2 className="sh-menu__grupo">{grupo.titulo}</h2>
            <div className="sh-menu__grade">
              {grupo.rotinas.filter((rotina) => naCasa(rotina, modos)).map((rotina) => {
                const { icone: IconeDaRotina } = ROTINAS[rotina];
                const rotulo = rotina === "mesa" ? rotuloDaMesa(modos) : ROTINAS[rotina].rotulo;
                return (
                  <button key={rotina} type="button" className="sh-menu__rotina" disabled={!disponivel(rotina)} onClick={() => aoEscolher(rotina)}>
                    <IconeDaRotina size={28} aria-hidden />
                    <span>{rotulo}</span>
                  </button>
                );
              })}
            </div>
          </section>
        ))}
        {vendendo && primeiroAcesso}
      </div>
    </div>
  );
}
