// Cardápio → Radar de insumos: o que está mais caro ou mais barato nas compras, e quanto muda o custo das fichas
// se um insumo caro for trocado por outro. Só preço de compra: exige a permissão de custos do estoque.
import { useEffect, useMemo, useState } from "react";
import { getRadarDeInsumos, type LinhaDoRadar } from "../../../api/client";
import { Alert, Money, Select, Tabs, TextField } from "../../../design-system";
import { SimuladorDeTroca } from "./SimuladorDeTroca";
import { TabelaDoRadar } from "./TabelaDoRadar";
import { FILTRO_INICIAL, categoriasDoRadar, filtrarRadar, resumirRadar, type FiltroDoRadar } from "./regrasDoRadar";
import "./radar.css";

const ABAS = [{ value: "radar", label: "Radar de preços" }, { value: "simulador", label: "Simulador de troca" }];
const SITUACOES = [
  { value: "TODOS", label: "Todos" }, { value: "SUBIU", label: "Subiram" }, { value: "CAIU", label: "Caíram" }, { value: "ESTAVEL", label: "Estáveis" },
];

export function RadarInsumos() {
  const [aba, setAba] = useState("radar");
  const [linhas, setLinhas] = useState<LinhaDoRadar[]>([]);
  const [carregando, setCarregando] = useState(true);
  const [erro, setErro] = useState<string | null>(null);
  const [filtro, setFiltro] = useState<FiltroDoRadar>(FILTRO_INICIAL);
  const [origem, setOrigem] = useState<{ id: string; name: string } | null>(null);

  useEffect(() => {
    let ativo = true;
    getRadarDeInsumos()
      .then((r) => { if (ativo) setLinhas(r.linhas); })
      .catch((e: unknown) => { if (ativo) setErro(e instanceof Error ? e.message : "Não foi possível carregar o radar."); })
      .finally(() => { if (ativo) setCarregando(false); });
    return () => { ativo = false; };
  }, []);

  const visiveis = useMemo(() => filtrarRadar(linhas, filtro), [linhas, filtro]);
  const resumo = useMemo(() => resumirRadar(linhas), [linhas]);
  const categorias = useMemo(() => categoriasDoRadar(linhas), [linhas]);

  return (
    <div className="ri-tela">
      <Tabs value={aba} onChange={setAba} tabs={ABAS} aria-label="Radar de insumos" />
      {erro && <Alert tone="error">{erro}</Alert>}

      {aba === "radar" && (
        <>
          <p className="ri-intro">Preço pago nos últimos 30 dias contra a média dos 90 dias anteriores, ponderada pela quantidade. Puxe o cardápio para o que está barato e segure o que está caro.</p>
          {!carregando && !erro && (
            <div className="ri-resumo">
              <div><strong>{resumo.subiram}</strong> insumos subiram<small>custaram <Money value={resumo.custoDaAlta} decimals={0} /> a mais no mês</small></div>
              <div><strong>{resumo.cairam}</strong> insumos caíram<small>pouparam <Money value={resumo.ganhoDaQueda} decimals={0} /> no mês</small></div>
            </div>
          )}
          <div className="ri-filtros">
            <Select label="Situação" value={filtro.situacao} options={SITUACOES} onChange={(e) => setFiltro({ ...filtro, situacao: e.target.value as FiltroDoRadar["situacao"] })} />
            <Select label="Categoria" value={filtro.categoria} placeholder="Todas" options={categorias.map((c) => ({ value: c, label: c }))} onChange={(e) => setFiltro({ ...filtro, categoria: e.target.value })} />
            <TextField label="Buscar insumo" value={filtro.busca} onChange={(e) => setFiltro({ ...filtro, busca: e.target.value })} />
          </div>
          {carregando
            ? <p role="status">Carregando…</p>
            : <TabelaDoRadar linhas={visiveis} onSimular={(l) => { setOrigem({ id: l.productId, name: l.name }); setAba("simulador"); }} />}
        </>
      )}

      {aba === "simulador" && <SimuladorDeTroca key={origem?.id ?? "vazio"} inicial={origem} />}
    </div>
  );
}
