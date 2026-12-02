// Cardápio → Radar de insumos: o que está mais caro ou mais barato nas compras, e quanto muda o custo das fichas
// se um insumo caro for trocado por outro. Só preço de compra: exige a permissão de custos do estoque.
import { useCallback, useEffect, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { AlertTriangle, Lock, RefreshCw } from "lucide-react";
import { ApiError, getRadarDeInsumos, type LinhaDoRadar, type PeriodoDoRadar } from "../../../api/client";
import { Button, Tabs, abaDoPainel, idDoPainel } from "../../../design-system";
import { PainelDoRadar } from "./PainelDoRadar";
import { SimuladorDeTroca, type EstadoDaTroca } from "./SimuladorDeTroca";
import { aplicarFiltroNaUrl, contarPorSituacao, ehAba, filtroDaUrl, type Aba, type FiltroDoRadar } from "./regrasDoRadar";
import { Viloes } from "./Viloes";
import { aplicarFiltroDosViloesNaUrl, filtroDosViloesDaUrl, type FiltroDosViloes } from "./regrasDosViloes";
import "./radar.css";

const ID_DAS_ABAS = "ri-abas";

type Carga = { linhas: LinhaDoRadar[]; periodo: PeriodoDoRadar | null; carregando: boolean; erro: { texto: string; semPermissao: boolean } | null };

function trocaDaUrl(params: URLSearchParams): EstadoDaTroca {
  const insumo = (id: string | null, nome: string | null) => (id && nome ? { id, name: nome } : null);
  const fator = Number(params.get("fator"));
  return {
    de: insumo(params.get("de"), params.get("deNome")),
    para: insumo(params.get("para"), params.get("paraNome")),
    fator: Number.isFinite(fator) && fator >= 0.2 && fator <= 5 ? fator : 1,
  };
}

function aplicarTrocaNaUrl(params: URLSearchParams, troca: EstadoDaTroca): URLSearchParams {
  const n = new URLSearchParams(params);
  const grava = (chave: string, valor: string | undefined) => (valor ? n.set(chave, valor) : n.delete(chave));
  grava("de", troca.de?.id);
  grava("deNome", troca.de?.name);
  grava("para", troca.para?.id);
  grava("paraNome", troca.para?.name);
  grava("fator", troca.fator !== 1 ? String(troca.fator) : undefined);
  return n;
}

export function RadarInsumos() {
  // Aba, filtros e troca ficam no endereço: o voltar do navegador e o link aberto mostram a mesma visão.
  const [params, setParams] = useSearchParams();
  const aba: Aba = ehAba(params.get("aba")) ? (params.get("aba") as Aba) : "radar";
  const filtro = filtroDaUrl(params);
  const troca = trocaDaUrl(params);
  const filtroDosViloes = filtroDosViloesDaUrl(params);
  const [carga, setCarga] = useState<Carga>({ linhas: [], periodo: null, carregando: true, erro: null });
  const [focarSubstituto, setFocarSubstituto] = useState(false);
  const ultimaCarga = useRef(0);

  const carregar = useCallback(() => {
    const numero = ++ultimaCarga.current;
    setCarga((c) => ({ ...c, carregando: true, erro: null }));
    getRadarDeInsumos()
      .then((r) => { if (numero === ultimaCarga.current) setCarga({ linhas: r.linhas, periodo: r.periodo, carregando: false, erro: null }); })
      .catch((e: unknown) => {
        if (numero !== ultimaCarga.current) return;
        const semPermissao = e instanceof ApiError && e.status === 403;
        setCarga({ linhas: [], periodo: null, carregando: false, erro: { texto: e instanceof Error ? e.message : "Erro ao carregar.", semPermissao } });
      });
  }, []);

  useEffect(() => { carregar(); }, [carregar]);

  const mudarParams = (mudar: (p: URLSearchParams) => URLSearchParams, empilhar = false) =>
    setParams((p) => mudar(p), { replace: !empilhar });
  const irPara = (nova: Aba) => { setFocarSubstituto(false); mudarParams((p) => { const n = new URLSearchParams(p); n.set("aba", nova); return n; }, true); };
  const mudarFiltro = (novo: FiltroDoRadar) => mudarParams((p) => aplicarFiltroNaUrl(p, novo));
  const mudarTroca = (nova: EstadoDaTroca) => { setFocarSubstituto(false); mudarParams((p) => aplicarTrocaNaUrl(p, nova)); };

  const mudarFiltroDosViloes = (novo: FiltroDosViloes) => mudarParams((p) => aplicarFiltroDosViloesNaUrl(p, novo));

  const simular = (insumo: { productId: string; name: string }) => {
    setFocarSubstituto(true);
    mudarParams((p) => {
      const n = aplicarTrocaNaUrl(p, { de: { id: insumo.productId, name: insumo.name }, para: null, fator: 1 });
      n.set("aba", "simulador");
      return n;
    }, true);
  };

  const contagem = contarPorSituacao(carga.linhas);
  const abas = [
    { value: "radar", label: carga.carregando || carga.erro ? "Radar de preços" : `Radar de preços (${contagem.TODOS})` },
    { value: "viloes", label: "Vilões do salão" },
    { value: "simulador", label: "Simulador de troca" },
  ];

  if (carga.erro?.semPermissao) {
    return (
      <div className="ri-tela">
        <div className="ri-bloqueio" role="alert">
          <Lock size={20} aria-hidden="true" />
          <div>
            <strong>Esta tela mostra preços de compra.</strong>
            <p>Você precisa da permissão “Custos do estoque” para usá-la. Peça ao administrador em Configurações → Usuários.</p>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="ri-tela">
      <div className="ri-topo">
        <Tabs value={aba} onChange={(v) => ehAba(v) && irPara(v)} tabs={abas} idBase={ID_DAS_ABAS} aria-label="Radar de insumos" />
        {aba === "radar" && (
          <Button variant="secondary" size="sm" leadingIcon={<RefreshCw size={14} className={carga.carregando ? "ri-girando" : undefined} />} onClick={carregar} disabled={carga.carregando}>
            Atualizar
          </Button>
        )}
      </div>

      <div id={idDoPainel(ID_DAS_ABAS)} role="tabpanel" aria-labelledby={abaDoPainel(ID_DAS_ABAS, aba)} className="ri-painel-aba">
        {aba === "radar" && (
          carga.carregando ? (
            <div className="ri-esqueletos" role="status" aria-label="Carregando o radar de preços">
              <div className="ri-esqueleto ri-esqueleto--curto" />
              <div className="ri-esqueleto-kpis">{[0, 1, 2].map((i) => <div key={i} className="ri-esqueleto" />)}</div>
              {[0, 1, 2, 3, 4].map((i) => <div key={i} className="ri-esqueleto ri-esqueleto--linha" />)}
            </div>
          ) : carga.erro ? (
            <div className="ri-erro" role="alert">
              <AlertTriangle size={20} aria-hidden="true" />
              <div>
                <strong>Não foi possível carregar o radar.</strong>
                <p>{carga.erro.texto}</p>
              </div>
              <Button variant="secondary" size="sm" leadingIcon={<RefreshCw size={14} />} onClick={carregar}>Tentar de novo</Button>
            </div>
          ) : (
            <PainelDoRadar linhas={carga.linhas} periodo={carga.periodo} filtro={filtro} onFiltro={mudarFiltro} onSimular={simular} />
          )
        )}
        {aba === "viloes" && <Viloes filtro={filtroDosViloes} onFiltro={mudarFiltroDosViloes} onSimular={simular} />}
        {aba === "simulador" && <SimuladorDeTroca estado={troca} onMudar={mudarTroca} focarSubstituto={focarSubstituto} />}
      </div>
    </div>
  );
}
