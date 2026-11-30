import { AlertTriangle, CheckCircle2, Info, Search, TrendingDown, TrendingUp, X } from "lucide-react";
import type { LinhaDoRadar, PeriodoDoRadar } from "../../../api/client";
import { Button, EmptyState, Money, Select } from "../../../design-system";
import { TabelaDoRadar } from "./TabelaDoRadar";
import {
  FILTRO_INICIAL, ORDENS, categoriasDoRadar, contarPorSituacao, diaMes, filtrarRadar, nomeDaCategoria, resumirRadar,
  vereditoDoRadar, type FiltroDaSituacao, type FiltroDoRadar, type OrdemDoRadar,
} from "./regrasDoRadar";

type Props = {
  linhas: LinhaDoRadar[];
  periodo: PeriodoDoRadar | null;
  filtro: FiltroDoRadar;
  onFiltro: (filtro: FiltroDoRadar) => void;
  onSimular: (linha: LinhaDoRadar) => void;
};

const ICONE_DO_VEREDITO = { success: CheckCircle2, warning: AlertTriangle, info: Info } as const;

export function PainelDoRadar({ linhas, periodo, filtro, onFiltro, onSimular }: Props) {
  const resumo = resumirRadar(linhas);
  const contagem = contarPorSituacao(linhas);
  const visiveis = filtrarRadar(linhas, filtro);
  const veredito = vereditoDoRadar(linhas);
  const IconeVeredito = ICONE_DO_VEREDITO[veredito.tom];
  const filtrando = filtro.situacao !== "TODOS" || !!filtro.categoria || !!filtro.busca.trim();
  const muda = (parcial: Partial<FiltroDoRadar>) => onFiltro({ ...filtro, ...parcial });
  // Clicar no cartão já ativo volta para todos (como em Pedidos de compra).
  const alternar = (situacao: FiltroDaSituacao) => {
    const nova = filtro.situacao === situacao ? "TODOS" : situacao;
    // "Caíram" lê melhor pela maior queda; "Subiram", pela maior alta.
    const ordem: OrdemDoRadar = nova === "CAIU" ? "queda" : nova === "SUBIU" ? "alta" : filtro.ordem;
    muda({ situacao: nova, ordem });
  };

  if (linhas.length === 0) {
    return (
      <EmptyState
        title="Ainda não há o que comparar"
        description="Entram os insumos de comida com compra nos últimos 30 dias e pelo menos 2 compras nos 90 dias anteriores."
      />
    );
  }

  return (
    <div className="ri-painel">
      {periodo && (
        <p className="ri-ajuda">
          Compras de <strong>{diaMes(periodo.recente.de)} a {diaMes(periodo.recente.ate)}</strong> comparadas com a média de{" "}
          {diaMes(periodo.base.de)} a {diaMes(periodo.base.ate)}, ponderada pela quantidade. Só insumos de comida; a partir de 8% de variação o insumo conta como subiu ou caiu.
        </p>
      )}

      <div className={`ri-veredito ri-veredito--${veredito.tom}`} role="status">
        <IconeVeredito size={18} aria-hidden="true" />
        <span>{veredito.texto}</span>
      </div>

      <div className="ri-kpis" role="group" aria-label="Filtrar pela variação de preço">
        <button type="button" className={`ri-kpi ri-kpi--success${filtro.situacao === "CAIU" ? " ri-kpi--ativo" : ""}`} aria-pressed={filtro.situacao === "CAIU"} onClick={() => alternar("CAIU")}>
          <span className="ri-kpi-rotulo"><TrendingDown size={15} aria-hidden="true" /> Caíram de preço</span>
          <span className="ri-kpi-valor">{resumo.cairam} {resumo.cairam === 1 ? "insumo" : "insumos"}</span>
          <span className="ri-kpi-legenda">pouparam <Money value={resumo.ganhoDaQueda} decimals={0} /> no mês</span>
        </button>
        <button type="button" className={`ri-kpi ri-kpi--danger${filtro.situacao === "SUBIU" ? " ri-kpi--ativo" : ""}`} aria-pressed={filtro.situacao === "SUBIU"} onClick={() => alternar("SUBIU")}>
          <span className="ri-kpi-rotulo"><TrendingUp size={15} aria-hidden="true" /> Subiram de preço</span>
          <span className="ri-kpi-valor">{resumo.subiram} {resumo.subiram === 1 ? "insumo" : "insumos"}</span>
          <span className="ri-kpi-legenda">custaram <Money value={resumo.custoDaAlta} decimals={0} /> a mais no mês</span>
        </button>
        <button type="button" className={`ri-kpi ri-kpi--neutral${filtro.situacao === "ESTAVEL" ? " ri-kpi--ativo" : ""}`} aria-pressed={filtro.situacao === "ESTAVEL"} onClick={() => alternar("ESTAVEL")}>
          <span className="ri-kpi-rotulo">Estáveis</span>
          <span className="ri-kpi-valor">{resumo.estaveis} {resumo.estaveis === 1 ? "insumo" : "insumos"}</span>
          <span className="ri-kpi-legenda">variaram menos de 8%</span>
        </button>
      </div>

      <div className="ri-filtros">
        <div className="ri-busca ri-busca--lista">
          <Search size={16} aria-hidden="true" />
          <input
            type="search"
            value={filtro.busca}
            onChange={(e) => muda({ busca: e.target.value })}
            placeholder="Buscar insumo"
            aria-label="Buscar insumo pelo nome"
          />
          {filtro.busca && (
            <button type="button" className="ri-busca-limpar" aria-label="Limpar busca" onClick={() => muda({ busca: "" })}>
              <X size={15} />
            </button>
          )}
        </div>
        <Select
          aria-label="Categoria"
          value={filtro.categoria}
          placeholder="Todas as categorias"
          options={categoriasDoRadar(linhas).map((c) => ({ value: c, label: nomeDaCategoria(c) }))}
          onChange={(e) => muda({ categoria: e.target.value })}
        />
        <Select aria-label="Ordenar por" value={filtro.ordem} options={ORDENS} onChange={(e) => muda({ ordem: e.target.value as OrdemDoRadar })} />
      </div>

      <div className="ri-resultado-linha" aria-live="polite">
        <span><strong>{visiveis.length}</strong> de {contagem.TODOS} insumos</span>
        {filtrando && <button type="button" className="ri-link" onClick={() => onFiltro({ ...FILTRO_INICIAL, ordem: filtro.ordem })}>Limpar filtros</button>}
      </div>

      {visiveis.length === 0 ? (
        <EmptyState
          title="Nenhum insumo nesse filtro"
          description="Mude a busca ou a categoria, ou veja todos os insumos."
          action={<Button variant="secondary" size="sm" onClick={() => onFiltro(FILTRO_INICIAL)}>Ver todos</Button>}
        />
      ) : (
        <TabelaDoRadar linhas={visiveis} onSimular={onSimular} />
      )}
    </div>
  );
}
