// O que as telas de relatório com período têm em comum: filtros, datas e o aviso de valores escondidos.
import { Calendar, ListFilter } from "lucide-react";
import { useRef, useState } from "react";

import { type FiltroDeVendas, type TipoDeConta } from "../../../api/pdvRelatorios";
import { Aviso, Botao } from "../../../ui";

type Periodo = { periodo: { de: string; ate: string }; hoje: string; turnoAberto: { numero: number; dia: string } | null };

const TURNOS = [{ valor: undefined, rotulo: "Os dois turnos" }, { valor: 1, rotulo: "1º turno" }, { valor: 2, rotulo: "2º turno" }] as const;
const TIPOS: Array<{ valor?: TipoDeConta; rotulo: string }> = [{ rotulo: "Todas" }, { valor: "MESA", rotulo: "Mesa" }, { valor: "COMANDA", rotulo: "Comanda" }, { valor: "BALCAO", rotulo: "Balcão" }];

const meioDia = (dia: string) => new Date(`${dia}T12:00:00Z`);
export const somarDias = (dia: string, dias: number) => new Date(meioDia(dia).getTime() + dias * 86_400_000).toISOString().slice(0, 10);
export const formatar = (dia: string, opcoes: Intl.DateTimeFormatOptions) => meioDia(dia).toLocaleDateString("pt-BR", { timeZone: "UTC", ...opcoes });
export const curto = (dia: string) => formatar(dia, { day: "2-digit", month: "2-digit" });

/** Os atalhos contam a partir do dia do movimento: depois da meia-noite ele ainda é o do turno aberto. */
function atalhos(ref: string) {
  const ontem = somarDias(ref, -1);
  return [
    { rotulo: "Hoje", de: ref, ate: ref },
    { rotulo: "Ontem", de: ontem, ate: ontem },
    { rotulo: "7 dias", de: somarDias(ref, -6), ate: ref },
    { rotulo: "Este mês", de: `${ref.slice(0, 8)}01`, ate: ref },
  ];
}

export function Segmentos<V>({ nome, opcoes, atual, aoEscolher }: { nome: string; opcoes: ReadonlyArray<{ valor?: V; rotulo: string }>; atual: V | undefined; aoEscolher: (v: V | undefined) => void }) {
  return (
    <div className="sh-painel__turnos" role="group" aria-label={nome}>
      {opcoes.map((o) => <button key={o.rotulo} type="button" aria-pressed={atual === o.valor} onClick={() => aoEscolher(o.valor)}>{o.rotulo}</button>)}
    </div>
  );
}

export function Filtros({ filtro, dados, aoMudar }: { filtro: FiltroDeVendas; dados: Periodo | null; aoMudar: (f: FiltroDeVendas) => void }) {
  const [datas, setDatas] = useState(false);
  const [mais, setMais] = useState(false);
  // A última resposta continua valendo enquanto relê ou se o servidor recusar o período: os atalhos não somem.
  const ultimo = useRef<Periodo | null>(null);
  if (dados) ultimo.current = dados;
  const hoje = ultimo.current?.hoje;
  const referencia = ultimo.current ? ultimo.current.turnoAberto?.dia ?? ultimo.current.hoje : null;
  // Enquanto relê, o período escolhido continua na tela.
  const de = filtro.de ?? dados?.periodo.de ?? "";
  const ate = filtro.ate ?? dados?.periodo.ate ?? "";
  const periodo = (novoDe: string, novoAte: string) => aoMudar({ ...filtro, de: novoDe, ate: novoAte });
  // Digitando o ano, o campo passa por 0002, 0020, 0202: só vale quando o ano estiver inteiro.
  const inteira = (dia: string) => dia >= "2000-01-01";
  const turno = TURNOS.find((t) => t.valor === filtro.turno)!.rotulo.toLowerCase();
  const tipo = filtro.tipo ? TIPOS.find((t) => t.valor === filtro.tipo)!.rotulo.toLowerCase() : "todas as contas";
  return (
    <div className="sh-painel__filtros">
      {referencia && (
        <div className="sh-painel__turnos" role="group" aria-label="Período">
          {atalhos(referencia).map((a) => <button key={a.rotulo} type="button" aria-pressed={de === a.de && ate === a.ate} onClick={() => periodo(a.de, a.ate)}>{a.rotulo}</button>)}
        </div>
      )}
      <button type="button" className="sh-painel__botao" aria-expanded={datas} onClick={() => setDatas(!datas)}>
        <Calendar size={20} aria-hidden />{de ? (de === ate ? curto(de) : `${curto(de)} a ${curto(ate)}`) : "Período"}
      </button>
      {datas && (
        <div className="sh-painel__datas">
          <label>De<input type="date" defaultValue={de} key={de} max={hoje} onChange={(e) => inteira(e.target.value) && periodo(e.target.value, e.target.value > ate ? e.target.value : ate)} /></label>
          <label>Até<input type="date" defaultValue={ate} key={ate} max={hoje} onChange={(e) => inteira(e.target.value) && periodo(e.target.value < de ? e.target.value : de, e.target.value)} /></label>
        </div>
      )}
      <button type="button" className="sh-painel__botao sh-painel__mais" aria-expanded={mais} onClick={() => setMais(!mais)}>
        <ListFilter size={20} aria-hidden />Filtros: {turno}, {tipo}
      </button>
      <div className={`sh-painel__extras${mais ? " sh-painel__extras--abertos" : ""}`}>
        <Segmentos nome="Turno" opcoes={TURNOS} atual={filtro.turno} aoEscolher={(v) => aoMudar({ ...filtro, turno: v })} />
        <Segmentos nome="Tipo de conta" opcoes={TIPOS} atual={filtro.tipo} aoEscolher={(v) => aoMudar({ ...filtro, tipo: v })} />
      </div>
    </div>
  );
}

/** Período que terminou antes do dia do movimento não muda mais com a venda de agora. */
export const jaPassou = (d: Periodo) => d.periodo.ate < (d.turnoAberto?.dia ?? d.hoje);

/** Tira o que ficou sem valor, para o filtro mudar de verdade. */
export const limpo = <F extends object>(f: F) => Object.fromEntries(Object.entries(f).filter(([, v]) => v !== undefined)) as F;

export const dataEHora = (quando: string) =>
  new Date(quando).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }).replace(",", " ·");

export function Escondidos({ dados, texto, aoVerAte }: { dados: Periodo & { caixaAbertoDesde: string | null }; texto: string; aoVerAte: (dia: string) => void }) {
  const vespera = dados.caixaAbertoDesde && somarDias(dados.caixaAbertoDesde, -1);
  return (
    <Aviso tom="neutro" titulo="Valores de venda escondidos">
      {texto}
      {vespera && vespera >= dados.periodo.de && <Botao variante="secundario" onClick={() => aoVerAte(vespera)}>Ver até {curto(vespera)}</Botao>}
    </Aviso>
  );
}
