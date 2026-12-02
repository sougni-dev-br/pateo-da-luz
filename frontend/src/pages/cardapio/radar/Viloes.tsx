// Aba Vilões: o preço de compra cruzado com as fichas e as vendas do mês, do salão ou do delivery.
// Responde "quais insumos e quais pratos mais pesam no custo", com a cobertura dos dados à vista.
import { useCallback, useEffect, useRef, useState } from "react";
import { AlertTriangle, CheckCircle2, Info, Lock, RefreshCw, Search, X } from "lucide-react";
import { ApiError, getViloes, type CanalDosViloes, type DadosDosViloes } from "../../../api/client";
import { Button, EmptyState, Money, Select } from "../../../design-system";
import { AvisoDeImportacao, VendasDeFora } from "./AvisosDoDelivery";
import { CANAIS_DOS_VILOES, TEXTOS_DO_CANAL, textoDaCobertura } from "./canaisDosViloes";
import { diaMes } from "./regrasDoRadar";
import {
  FILTRO_INICIAL_DOS_VILOES, ORDENS_DOS_INSUMOS, ORDENS_DOS_PRATOS, TITULO_DO_CARTAO, contarPorClasse, filtrarInsumos, filtrarPratos,
  resumirInsumos, resumirPratos, type FiltroDeClasse, type FiltroDosViloes, type OrdemDosInsumos, type OrdemDosPratos, type Visao,
} from "./regrasDosViloes";
import { TabelaDeInsumosVilao } from "./TabelaDeInsumosVilao";
import { TabelaDePratosVilao } from "./TabelaDePratosVilao";

type Props = {
  filtro: FiltroDosViloes;
  onFiltro: (filtro: FiltroDosViloes) => void;
  onSimular: (insumo: { productId: string; name: string }) => void;
};

type Carga = { canal: CanalDosViloes; dados: DadosDosViloes | null; carregando: boolean; erro: { texto: string; semPermissao: boolean } | null };

const CLASSES: Array<{ valor: Exclude<FiltroDeClasse, "TODOS" | "NEUTRO">; tom: "danger" | "success" | "neutral"; legenda: string }> = [
  { valor: "VILAO", tom: "danger", legenda: "subiram de preço e pesam nos pratos" },
  { valor: "HEROI", tom: "success", legenda: "baixaram de preço e aliviaram o custo" },
  { valor: "CARO_ESTAVEL", tom: "neutral", legenda: "gastam muito, mas o preço não mudou" },
];

const plural = (n: number, um: string, varios: string) => `${n} ${n === 1 ? um : varios}`;

export function Viloes({ filtro, onFiltro, onSimular }: Props) {
  // Trocar de canal mantém a visão e a ordem, mas a busca e a classe valiam para a outra lista.
  const trocarCanal = (canal: CanalDosViloes) => onFiltro({ ...filtro, canal, busca: "", classe: "TODOS" });
  return (
    <div className="ri-painel">
      <div className="ri-segmento" role="group" aria-label="Canal de venda">
        {CANAIS_DOS_VILOES.map(({ value, label }) => (
          <button key={value} type="button" aria-pressed={filtro.canal === value} onClick={() => filtro.canal !== value && trocarCanal(value)}>{label}</button>
        ))}
      </div>
      <ViloesDoCanal filtro={filtro} onFiltro={onFiltro} onSimular={onSimular} />
    </div>
  );
}

function ViloesDoCanal({ filtro, onFiltro, onSimular }: Props) {
  const canal = filtro.canal;
  const textos = TEXTOS_DO_CANAL[canal];
  const [carga, setCarga] = useState<Carga>({ canal, dados: null, carregando: true, erro: null });
  const ultimaCarga = useRef(0);

  const carregar = useCallback(() => {
    const numero = ++ultimaCarga.current;
    setCarga({ canal, dados: null, carregando: true, erro: null });
    getViloes(canal)
      .then((dados) => { if (numero === ultimaCarga.current) setCarga({ canal, dados, carregando: false, erro: null }); })
      .catch((e: unknown) => {
        if (numero !== ultimaCarga.current) return;
        setCarga({ canal, dados: null, carregando: false, erro: { texto: e instanceof Error ? e.message : "Erro ao carregar.", semPermissao: e instanceof ApiError && e.status === 403 } });
      });
  }, [canal]);

  useEffect(() => { carregar(); }, [carregar]);

  // Entre a troca do canal e a nova carga, os dados na mão são do outro: não mostrar com os textos deste.
  if (carga.carregando || carga.canal !== canal) {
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
  const delivery = canal === "delivery" ? dados.delivery : undefined;

  if (dados.pratos.length === 0) {
    const semItens = !!delivery && delivery.pedidosComItens === 0 && delivery.pedidosNoPeriodo > 0;
    return (
      <>
        {delivery && !semItens && <AvisoDeImportacao delivery={delivery} />}
        <EmptyState
          title={semItens ? "Os itens dos pedidos ainda não foram importados" : "Ainda não há pratos para analisar"}
          description={semItens ? "A importação dos itens da 99 roda de madrugada, junto com as vendas. Volte amanhã." : textos.semPratos}
        />
        <p className="ri-ajuda ri-cobertura">{textoDaCobertura(dados, canal)}</p>
        {delivery && <VendasDeFora delivery={delivery} />}
      </>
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
    ? <>Estimativa: a alta de preços custou cerca de <Money value={resumoInsumos.custoDeTodasAsAltas} decimals={0} /> a mais nos pratos do {textos.nome} no último mês (soma todos os insumos que subiram, também os de menor gasto){resumoInsumos.ganhoDosHerois >= 1 && <>; as quedas pouparam <Money value={resumoInsumos.ganhoDosHerois} decimals={0} /></>}.</>
    : <>Nenhum insumo encareceu os pratos do {textos.nome} no último mês.</>;

  return (
    <>
      <p className="ri-ajuda">
        Vendas {delivery ? "da 99 " : ""}de <strong>{diaMes(dados.periodoDoVolume.de)} a {diaMes(dados.periodoDoVolume.ate)}</strong> ({dados.periodoDoVolume.dias} dias fechados) multiplicadas pelo custo da ficha técnica do {textos.nome}.
        {delivery && <> O preço é o que entra no caixa por unidade: o preço do item no pedido{delivery.razaoLiquida != null && <> menos descontos e taxas (em média, {Math.round(delivery.razaoLiquida * 100)}% chega)</>}. iFood e Keeta não informam os itens e ficam de fora.</>}
        {dados.cmvMedioPct != null && <> CMV médio do {textos.nome} no período: <strong>{dados.cmvMedioPct.toLocaleString("pt-BR", { maximumFractionDigits: 1 })}%</strong>.</>}
      </p>

      {delivery && <AvisoDeImportacao delivery={delivery} />}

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
              <span className="ri-kpi-rotulo">{TITULO_DO_CARTAO[valor]}</span>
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
            : <>Nenhum prato custou mais que o CMV médio do {textos.nome}.</>}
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
        <TabelaDeInsumosVilao insumos={insumos} canal={canal} onSimular={onSimular} />
      ) : (
        <TabelaDePratosVilao pratos={pratos} canal={canal} cmvMedioPct={dados.cmvMedioPct} onSimular={onSimular} />
      )}

      <p className="ri-ajuda ri-cobertura"><Info size={14} aria-hidden="true" /> {textoDaCobertura(dados, canal)}{dados.cobertura.insumosSemHistorico > 0 && <> {plural(dados.cobertura.insumosSemHistorico, "insumo ainda não tem", "insumos ainda não têm")} histórico de preço para comparar.</>}</p>
      {delivery && <VendasDeFora delivery={delivery} />}
    </>
  );
}
