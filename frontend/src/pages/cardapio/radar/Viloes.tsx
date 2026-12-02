// Aba Vilões: o preço de compra cruzado com as fichas do salão e as vendas do mês.
// Responde "quais insumos e quais pratos mais pesam no custo", com a cobertura dos dados à vista.
import { useCallback, useEffect, useRef, useState } from "react";
import { AlertTriangle, CheckCircle2, Info, Lock, RefreshCw, Search, X } from "lucide-react";
import { ApiError, getViloesDoSalao, type ViloesDoSalao } from "../../../api/client";
import { Button, EmptyState, Money, Select } from "../../../design-system";
import { diaMes } from "./regrasDoRadar";
import {
  FILTRO_INICIAL_DOS_VILOES, ORDENS_DOS_INSUMOS, ORDENS_DOS_PRATOS, ROTULO_DA_CLASSE, contarPorClasse, filtrarInsumos, filtrarPratos,
  resumirInsumos, resumirPratos, type FiltroDeClasse, type FiltroDosViloes, type OrdemDosInsumos, type OrdemDosPratos, type Visao,
} from "./regrasDosViloes";
import { TabelaDeInsumosVilao } from "./TabelaDeInsumosVilao";
import { TabelaDePratosVilao } from "./TabelaDePratosVilao";

type Props = {
  filtro: FiltroDosViloes;
  onFiltro: (filtro: FiltroDosViloes) => void;
  onSimular: (insumo: { productId: string; name: string }) => void;
};

type Carga = { dados: ViloesDoSalao | null; carregando: boolean; erro: { texto: string; semPermissao: boolean } | null };

const CLASSES: Array<{ valor: Exclude<FiltroDeClasse, "TODOS" | "NEUTRO">; tom: "danger" | "success" | "neutral"; legenda: string }> = [
  { valor: "VILAO", tom: "danger", legenda: "subiram de preço e pesam nos pratos" },
  { valor: "HEROI", tom: "success", legenda: "baixaram de preço e aliviaram o custo" },
  { valor: "CARO_ESTAVEL", tom: "neutral", legenda: "gastam muito, mas o preço não mudou" },
];

const plural = (n: number, um: string, varios: string) => `${n} ${n === 1 ? um : varios}`;

/** Texto de cobertura: quantas fichas entraram e por que as outras ficaram de fora. */
function textoDaCobertura(dados: ViloesDoSalao): string {
  const c = dados.cobertura;
  const fora = [
    c.semVenda > 0 && `${c.semVenda} sem venda ligada ao PDV`,
    c.custoIncompleto > 0 && `${c.custoIncompleto} com custo incompleto`,
    c.semPreco > 0 && `${c.semPreco} sem preço de venda`,
  ].filter(Boolean);
  const base = `Analisadas ${c.analisadas} de ${plural(c.fichasDoSalao, "ficha do salão", "fichas do salão")}`;
  return fora.length ? `${base}. Ficaram de fora: ${fora.join("; ")}.` : `${base}.`;
}

export function Viloes({ filtro, onFiltro, onSimular }: Props) {
  const [carga, setCarga] = useState<Carga>({ dados: null, carregando: true, erro: null });
  const ultimaCarga = useRef(0);

  const carregar = useCallback(() => {
    const numero = ++ultimaCarga.current;
    setCarga((c) => ({ ...c, carregando: true, erro: null }));
    getViloesDoSalao()
      .then((dados) => { if (numero === ultimaCarga.current) setCarga({ dados, carregando: false, erro: null }); })
      .catch((e: unknown) => {
        if (numero !== ultimaCarga.current) return;
        setCarga({ dados: null, carregando: false, erro: { texto: e instanceof Error ? e.message : "Erro ao carregar.", semPermissao: e instanceof ApiError && e.status === 403 } });
      });
  }, []);

  useEffect(() => { carregar(); }, [carregar]);

  if (carga.carregando) {
    return (
      <div className="ri-esqueletos" role="status" aria-label="Carregando os vilões">
        <div className="ri-esqueleto ri-esqueleto--curto" />
        <div className="ri-esqueleto-kpis">{[0, 1, 2].map((i) => <div key={i} className="ri-esqueleto" />)}</div>
        {[0, 1, 2, 3, 4].map((i) => <div key={i} className="ri-esqueleto ri-esqueleto--linha" />)}
      </div>
    );
  }

  if (carga.erro?.semPermissao) {
    return (
      <div className="ri-bloqueio" role="alert">
        <Lock size={20} aria-hidden="true" />
        <div><strong>Esta tela mostra preços de compra.</strong><p>Você precisa da permissão “Custos do estoque” para usá-la.</p></div>
      </div>
    );
  }

  if (carga.erro || !carga.dados) {
    return (
      <div className="ri-erro" role="alert">
        <AlertTriangle size={20} aria-hidden="true" />
        <div><strong>Não foi possível carregar os vilões.</strong><p>{carga.erro?.texto}</p></div>
        <Button variant="secondary" size="sm" leadingIcon={<RefreshCw size={14} />} onClick={carregar}>Tentar de novo</Button>
      </div>
    );
  }

  const dados = carga.dados;
  const muda = (parcial: Partial<FiltroDosViloes>) => onFiltro({ ...filtro, ...parcial });
  const cobertura = <p className="ri-ajuda ri-cobertura">{textoDaCobertura(dados)}</p>;

  if (dados.pratos.length === 0) {
    return (
      <div className="ri-painel">
        <EmptyState
          title="Ainda não há pratos para analisar"
          description="Entram os pratos do salão com ficha técnica completa, preço de venda e produto do PDV ligado, com vendas nos últimos 30 dias."
        />
        {cobertura}
      </div>
    );
  }

  const resumoInsumos = resumirInsumos(dados.insumos);
  const resumoPratos = resumirPratos(dados.pratos);
  const contagem = contarPorClasse(dados.insumos);
  const insumos = filtrarInsumos(dados.insumos, filtro);
  const pratos = filtrarPratos(dados.pratos, filtro);
  const visiveis = filtro.visao === "insumos" ? insumos.length : pratos.length;
  const total = filtro.visao === "insumos" ? dados.insumos.length : dados.pratos.length;
  const filtrando = !!filtro.busca.trim() || (filtro.visao === "insumos" && filtro.classe !== "TODOS");
  const alternarClasse = (classe: FiltroDeClasse) => muda({ classe: filtro.classe === classe ? "TODOS" : classe, visao: "insumos" });

  const temAlta = resumoInsumos.custoDeTodasAsAltas >= 1;
  const IconeVeredito = temAlta ? AlertTriangle : CheckCircle2;
  const tomDoVeredito = temAlta ? "warning" : "success";
  const veredito = temAlta
    ? <>Estimativa: a alta de preços custou cerca de <Money value={resumoInsumos.custoDeTodasAsAltas} decimals={0} /> a mais nos pratos do salão no último mês (soma todos os insumos que subiram, também os de menor gasto){resumoInsumos.ganhoDosHerois >= 1 && <>; as quedas pouparam <Money value={resumoInsumos.ganhoDosHerois} decimals={0} /></>}.</>
    : <>Nenhum insumo encareceu os pratos do salão no último mês.</>;

  return (
    <div className="ri-painel">
      <p className="ri-ajuda">
        Vendas de <strong>{diaMes(dados.periodoDoVolume.de)} a {diaMes(dados.periodoDoVolume.ate)}</strong> ({dados.periodoDoVolume.dias} dias fechados) multiplicadas pelo custo da ficha técnica do salão.
        {dados.cmvMedioPct != null && <> CMV médio do salão no período: <strong>{dados.cmvMedioPct.toLocaleString("pt-BR", { maximumFractionDigits: 1 })}%</strong>.</>}
      </p>

      <div className={`ri-veredito ri-veredito--${tomDoVeredito}`} role="status">
        <IconeVeredito size={18} aria-hidden="true" />
        <span>{veredito}</span>
      </div>

      <div className="ri-kpis" role="group" aria-label="Filtrar insumos pela classe">
        {CLASSES.map(({ valor, tom, legenda }) => {
          const quantidade = contagem[valor];
          const ativo = filtro.visao === "insumos" && filtro.classe === valor;
          return (
            <button key={valor} type="button" className={`ri-kpi ri-kpi--${tom}${ativo ? " ri-kpi--ativo" : ""}`} aria-pressed={ativo} onClick={() => alternarClasse(valor)}>
              <span className="ri-kpi-rotulo">{ROTULO_DA_CLASSE[valor]}s</span>
              <span className="ri-kpi-valor">{plural(quantidade, "insumo", "insumos")}</span>
              <span className="ri-kpi-legenda">{legenda}</span>
            </button>
          );
        })}
      </div>

      <div className="ri-segmento" role="group" aria-label="O que ver">
        {(["insumos", "pratos"] as Visao[]).map((v) => (
          <button key={v} type="button" aria-pressed={filtro.visao === v} onClick={() => muda({ visao: v })}>
            {v === "insumos" ? `Insumos (${dados.insumos.length})` : `Pratos (${dados.pratos.length})`}
          </button>
        ))}
      </div>

      {filtro.visao === "pratos" && (
        <p className="ri-ajuda">
          {resumoPratos.acimaDaMedia > 0
            ? <><strong>{plural(resumoPratos.acimaDaMedia, "prato custou", "pratos custaram")}</strong> mais que o CMV médio, somando <Money value={resumoPratos.custoAcimaDaMedia} decimals={0} /> no mês.</>
            : <>Nenhum prato custou mais que o CMV médio do salão.</>}
          {resumoPratos.comCmvEmAlta > 0 && <> {plural(resumoPratos.comCmvEmAlta, "prato teve", "pratos tiveram")} o CMV subir 1 ponto ou mais com os preços atuais.</>}
        </p>
      )}

      <div className="ri-filtros ri-filtros--viloes">
        <div className="ri-busca ri-busca--lista">
          <Search size={16} aria-hidden="true" />
          <input
            type="search" value={filtro.busca} onChange={(e) => muda({ busca: e.target.value })}
            placeholder={filtro.visao === "insumos" ? "Buscar insumo" : "Buscar prato"} aria-label={filtro.visao === "insumos" ? "Buscar insumo pelo nome" : "Buscar prato pelo nome"}
          />
          {filtro.busca && (
            <button type="button" className="ri-busca-limpar" aria-label="Limpar busca" onClick={() => muda({ busca: "" })}><X size={15} /></button>
          )}
        </div>
        {filtro.visao === "insumos"
          ? <Select aria-label="Ordenar por" value={filtro.ordemInsumos} options={ORDENS_DOS_INSUMOS} onChange={(e) => muda({ ordemInsumos: e.target.value as OrdemDosInsumos })} />
          : <Select aria-label="Ordenar por" value={filtro.ordemPratos} options={ORDENS_DOS_PRATOS} onChange={(e) => muda({ ordemPratos: e.target.value as OrdemDosPratos })} />}
      </div>

      <div className="ri-resultado-linha" aria-live="polite">
        <span><strong>{visiveis}</strong> de {total === 1 ? (filtro.visao === "insumos" ? "1 insumo" : "1 prato") : `${total} ${filtro.visao === "insumos" ? "insumos" : "pratos"}`}</span>
        {filtrando && <button type="button" className="ri-link" onClick={() => muda({ busca: "", classe: "TODOS" })}>Limpar filtros</button>}
      </div>

      {visiveis === 0 ? (
        <EmptyState
          title={filtro.visao === "insumos" ? "Nenhum insumo nesse filtro" : "Nenhum prato nessa busca"}
          description="Mude a busca ou veja todos."
          action={<Button variant="secondary" size="sm" onClick={() => muda({ busca: "", classe: "TODOS" })}>Ver todos</Button>}
        />
      ) : filtro.visao === "insumos" ? (
        <TabelaDeInsumosVilao insumos={insumos} onSimular={onSimular} />
      ) : (
        <TabelaDePratosVilao pratos={pratos} cmvMedioPct={dados.cmvMedioPct} onSimular={onSimular} />
      )}

      <p className="ri-ajuda ri-cobertura"><Info size={14} aria-hidden="true" /> {textoDaCobertura(dados)}{dados.cobertura.insumosSemHistorico > 0 && <> {plural(dados.cobertura.insumosSemHistorico, "insumo ainda não tem", "insumos ainda não têm")} histórico de preço para comparar.</>}</p>
    </div>
  );
}
