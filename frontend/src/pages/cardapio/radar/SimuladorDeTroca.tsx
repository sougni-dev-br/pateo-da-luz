import { useEffect, useRef, useState, type ReactNode } from "react";
import { AlertTriangle, CheckCircle2, Info, Lightbulb } from "lucide-react";
import {
  getSimulacaoDeTroca, getSugestoesDeTroca,
  type FonteDoCustoDaFicha, type LadoDaTroca, type SimulacaoDeTroca, type SugestaoDeTroca,
} from "../../../api/client";
import { Alert, Button, EmptyState, Money, StatusBadge, Table } from "../../../design-system";
import { BuscaDeInsumo, type BuscaDeInsumoRef, type Insumo } from "./BuscaDeInsumo";
import {
  FATORES_RAPIDOS, diaMes, lerFator, pct, porUnidade, resumirSimulacao, rotuloDaEconomia, rotuloDoCardapio, sentidoDoEfeito,
} from "./regrasDoRadar";

export type EstadoDaTroca = { de: Insumo | null; para: Insumo | null; fator: number };

type Props = {
  estado: EstadoDaTroca;
  onMudar: (estado: EstadoDaTroca) => void;
  /** Veio do "Simular troca" do radar: o foco vai direto para o insumo que entra. */
  focarSubstituto?: boolean;
};

const ESPERA_DO_FATOR_MS = 350;
const TEXTO_DA_FONTE: Record<FonteDoCustoDaFicha, string> = {
  ESTOQUE: "custo médio do estoque, o mesmo das Fichas Técnicas",
  REFERENCIA: "custo de referência das compras, o mesmo das Fichas Técnicas",
};

type EstadoDasSugestoes = { itens: SugestaoDeTroca[]; carregando: boolean; erro: string | null };

export function SimuladorDeTroca({ estado, onMudar, focarSubstituto }: Props) {
  const { de, para, fator } = estado;
  // de/para vêm do endereço e são objetos novos a cada renderização: os efeitos dependem só dos ids.
  const deId = de?.id ?? null;
  const paraId = para?.id ?? null;
  const [fatorTexto, setFatorTexto] = useState(String(fator).replace(".", ","));
  const [outroFator, setOutroFator] = useState(!FATORES_RAPIDOS.some((f) => f.valor === fator));
  const [sugestoes, setSugestoes] = useState<EstadoDasSugestoes>({ itens: [], carregando: false, erro: null });
  const [resultado, setResultado] = useState<SimulacaoDeTroca | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [calculando, setCalculando] = useState(false);
  const buscaPara = useRef<BuscaDeInsumoRef>(null);
  // Cada simulação ganha um número: a resposta de uma antiga (outra sugestão clicada, insumo trocado) é descartada.
  const ultima = useRef(0);

  useEffect(() => {
    if (focarSubstituto) buscaPara.current?.focar();
  }, [focarSubstituto]);

  // Sugestões do insumo que sai.
  useEffect(() => {
    if (!deId) { setSugestoes({ itens: [], carregando: false, erro: null }); return; }
    let vale = true;
    setSugestoes({ itens: [], carregando: true, erro: null });
    getSugestoesDeTroca(deId)
      .then((r) => { if (vale) setSugestoes({ itens: r.sugestoes, carregando: false, erro: null }); })
      .catch((e: unknown) => {
        if (vale) setSugestoes({ itens: [], carregando: false, erro: e instanceof Error ? e.message : "Não foi possível carregar as sugestões." });
      });
    return () => { vale = false; };
  }, [deId]);

  // Com os dois insumos e a quantidade, a conta sai sozinha (o fator digitado espera um instante).
  useEffect(() => {
    const numero = ++ultima.current;
    setResultado(null);
    setErro(null);
    if (!deId || !paraId) { setCalculando(false); return; }
    setCalculando(true);
    const espera = setTimeout(() => {
      getSimulacaoDeTroca(deId, paraId, fator)
        .then((r) => { if (numero === ultima.current) setResultado(r); })
        .catch((e: unknown) => { if (numero === ultima.current) setErro(e instanceof Error ? e.message : "Não foi possível simular."); })
        .finally(() => { if (numero === ultima.current) setCalculando(false); });
    }, ESPERA_DO_FATOR_MS);
    return () => clearTimeout(espera);
  }, [deId, paraId, fator]);

  const mudarFator = (texto: string) => {
    setFatorTexto(texto);
    const lido = lerFator(texto);
    if (lido != null) onMudar({ ...estado, fator: lido });
  };
  const fatorInvalido = outroFator && lerFator(fatorTexto) == null;

  return (
    <div className="ri-simulador">
      <p className="ri-ajuda">
        Escolha um insumo caro e um substituto: a tela recalcula o custo por porção de cada ficha técnica que usa o insumo.
        Nada é gravado; serve para decidir o que testar na cozinha.
      </p>

      <div className="ri-passos">
        <BuscaDeInsumo
          label="1. Insumo que sai"
          escolhido={de}
          excluirId={para?.id}
          onEscolher={(p) => {
            onMudar({ ...estado, de: p, para: null });
            if (p) requestAnimationFrame(() => buscaPara.current?.focar());
          }}
        />
        <BuscaDeInsumo
          ref={buscaPara}
          label="2. Insumo que entra"
          escolhido={para}
          excluirId={de?.id}
          dica={de ? undefined : "Escolha primeiro o insumo que sai para ver as sugestões."}
          onEscolher={(p) => onMudar({ ...estado, para: p })}
        />
        <fieldset className="ri-passo ri-fator">
          <legend className="ri-passo-rotulo">3. Quanto do substituto</legend>
          <div className="ri-segmento" role="group" aria-label="Quantidade do substituto">
            {FATORES_RAPIDOS.map((f) => (
              <button
                key={f.valor}
                type="button"
                title={f.titulo}
                aria-pressed={!outroFator && fator === f.valor}
                onClick={() => { setOutroFator(false); setFatorTexto(String(f.valor).replace(".", ",")); onMudar({ ...estado, fator: f.valor }); }}
              >
                {f.rotulo}
              </button>
            ))}
            <button type="button" aria-pressed={outroFator} onClick={() => setOutroFator(true)}>Outra</button>
          </div>
          {outroFator && (
            <label className="ri-fator-outro">
              <span>Para cada 1 do original, usar</span>
              <input
                inputMode="decimal"
                value={fatorTexto}
                onChange={(e) => mudarFator(e.target.value)}
                aria-invalid={fatorInvalido}
                aria-describedby={fatorInvalido ? "ri-fator-erro" : undefined}
              />
              <span>do substituto</span>
            </label>
          )}
          {fatorInvalido && <small id="ri-fator-erro" className="ri-passo-erro">Use um número entre 0,2 e 5 (ex.: 1,15).</small>}
        </fieldset>
      </div>

      {de && (
        <Sugestoes
          estado={sugestoes}
          escolhido={para?.id ?? null}
          onUsar={(s) => onMudar({ ...estado, para: { id: s.produto.id, name: s.produto.name } })}
        />
      )}

      <section className="ri-resultado" aria-live="polite" aria-busy={calculando} aria-label="Resultado da simulação">
        {erro && <Alert tone="error">{erro}</Alert>}
        {calculando && (
          <div className="ri-esqueletos" role="status" aria-label="Calculando a troca">
            {[0, 1, 2].map((i) => <div key={i} className="ri-esqueleto" />)}
          </div>
        )}
        {!calculando && resultado && <ResultadoDaSimulacao resultado={resultado} />}
        {!de && (
          <EmptyState title="Escolha o insumo que sai" description="Comece por um insumo caro, ou use “Simular troca” num insumo da aba Radar de preços." />
        )}
      </section>
    </div>
  );
}

function Sugestoes({ estado, escolhido, onUsar }: { estado: EstadoDasSugestoes; escolhido: string | null; onUsar: (s: SugestaoDeTroca) => void }) {
  if (estado.carregando) return <p className="ri-sugestoes-aviso" role="status">Procurando substitutos no cadastro…</p>;
  if (estado.erro) return <Alert tone="warning">{estado.erro}</Alert>;
  if (estado.itens.length === 0) {
    return <p className="ri-sugestoes-aviso">Sem sugestão pronta para este insumo. Escolha o substituto pela busca acima.</p>;
  }
  return (
    <section className="ri-sugestoes" aria-labelledby="ri-sugestoes-titulo">
      <h3 id="ri-sugestoes-titulo"><Lightbulb size={16} aria-hidden="true" /> Sugestões para testar na cozinha</h3>
      <ul>
        {estado.itens.map((s) => {
          const ativo = s.produto.id === escolhido;
          return (
            <li key={s.produto.id} className={ativo ? "ri-sugestao ri-sugestao--ativa" : "ri-sugestao"}>
              <div className="ri-sugestao-corpo">
                <div className="ri-sugestao-topo">
                  <strong>{s.produto.name}</strong>
                  <span className="ri-un"><Money value={s.produto.averageCost} />{porUnidade(s.produto.unit)}</span>
                  {s.economia != null
                    ? <StatusBadge tone={s.economia > 0.005 ? "success" : s.economia < -0.005 ? "warning" : "neutral"}>{rotuloDaEconomia(s.economia)}</StatusBadge>
                    : <StatusBadge tone="neutral" title="Unidade diferente do original: compare pelo resultado da simulação">outra unidade</StatusBadge>}
                </div>
                <p>{s.nota}</p>
              </div>
              <Button variant={ativo ? "primary" : "secondary"} size="sm" onClick={() => onUsar(s)} aria-pressed={ativo} aria-label={`${ativo ? "Em uso" : "Usar este"}: ${s.produto.name}`}>
                {ativo ? "Em uso" : "Usar este"}
              </Button>
            </li>
          );
        })}
      </ul>
      <p className="ri-aviso">Pontos de partida: cada troca muda textura, tempo de preparo e sabor. Teste antes de colocar no buffet.</p>
    </section>
  );
}

function CustoDoLado({ rotulo, lado }: { rotulo: string; lado: LadoDaTroca }) {
  return (
    <div>
      <dt>{rotulo}</dt>
      <dd><span className="ri-custos-nome">{lado.name}</span> {lado.custo != null && lado.custo > 0 ? <><Money value={lado.custo} />{porUnidade(lado.unit)}</> : "sem custo"}</dd>
    </div>
  );
}

/** "economiza R$ 150 por mês" / "custa R$ 40 a mais por mês"; sem volume, nada (não é zero). */
function EfeitoDoMes({ valor }: { valor: number | null }) {
  if (valor == null) return <span className="ri-efeito ri-efeito--igual">—</span>;
  const sentido = sentidoDoEfeito(valor, 0.5);
  if (sentido === "igual") return <span className="ri-efeito ri-efeito--igual">sem mudança</span>;
  return (
    <span className={`ri-efeito ri-efeito--${sentido === "mais" ? "alta" : "queda"}`}>
      {sentido === "menos" ? "economiza " : "custa "}<Money value={Math.abs(valor)} decimals={0} />{sentido === "mais" ? " a mais" : ""}
    </span>
  );
}

/**
 * O número que decide a troca: a diferença por porção vezes o que o salão vendeu nos últimos 30 dias fechados. Só soma as fichas
 * com venda ligada; o resto aparece como "sem venda", para ninguém tomar o total como o efeito em toda a casa.
 */
function EconomiaNoMes({ volume, temFichaDoSalao }: { volume: SimulacaoDeTroca["volume"]; temFichaDoSalao: boolean }) {
  const { efeitoNoMes, fichasComVolume, fichasSemVolume } = volume;
  const periodo = `${diaMes(volume.de)} a ${diaMes(volume.ate)}`;
  if (fichasComVolume === 0) {
    // Só ficha do salão tem venda por prato: com ficha de delivery apenas, não há o que ligar.
    return (
      <p className="ri-mes ri-mes--vazio">
        {temFichaDoSalao
          ? "Sem venda do salão ligada a estas fichas, então o valor por mês não pôde ser calculado. Ligue os produtos do PDV aos pratos em Análise do Salão → Margem."
          : "O valor por mês só é calculado para fichas do salão; o delivery não tem venda por prato no ERP."}
      </p>
    );
  }
  const sentido = sentidoDoEfeito(efeitoNoMes, 0.5);
  const tom = sentido === "menos" ? "queda" : sentido === "mais" ? "alta" : "igual";
  const titulo = sentido === "menos" ? "Economia estimada" : sentido === "mais" ? "Custo a mais estimado" : "Sem mudança estimada";
  return (
    <section className={`ri-mes ri-mes--${tom}`} aria-label="Efeito da troca por mês">
      <span className="ri-mes-rotulo">{titulo} por mês</span>
      <strong className="ri-mes-valor"><Money value={Math.abs(efeitoNoMes)} decimals={0} /></strong>
      <small>
        Pelas vendas do salão de {periodo}: {fichasComVolume} {fichasComVolume === 1 ? "ficha com venda" : "fichas com venda"}
        {fichasSemVolume > 0 && <>; {fichasSemVolume === 1 ? "1 ficha sem venda ligada fica" : `${fichasSemVolume} fichas sem venda ligada ficam`} fora da conta (delivery, buffet ou prato sem vínculo no PDV)</>}.
        Estimativa: supõe o mesmo volume do último mês.
      </small>
    </section>
  );
}

function fraseDoResultado(resultado: SimulacaoDeTroca): ReactNode {
  const { fichas } = resultado;
  const resumo = resumirSimulacao(fichas);
  if (fichas.length === 0) return "Nenhuma ficha pôde ser calculada com essa troca. Veja abaixo o motivo de cada uma.";
  if (resumo.media < -0.005) {
    const fichasTexto = fichas.length === 1 ? "ficha fica mais barata" : "fichas ficam mais baratas";
    return <>{resumo.baratas} de {fichas.length} {fichasTexto}: em média economiza <Money value={-resumo.media} /> por porção ({pct(resumo.variacao)}).</>;
  }
  if (resumo.media > 0.005) return <>A troca deixa as fichas mais caras: em média <Money value={resumo.media} /> a mais por porção ({pct(resumo.variacao)}).</>;
  return "A troca praticamente não muda o custo das fichas.";
}

function ResultadoDaSimulacao({ resultado }: { resultado: SimulacaoDeTroca }) {
  const { fichas, ignoradas } = resultado;
  if (resultado.fichasQueUsam === 0) {
    return <EmptyState title={`Nenhuma ficha ativa usa ${resultado.de.name}`} description="Escolha outro insumo que sai. Só entram as fichas técnicas ativas." />;
  }
  const resumo = resumirSimulacao(fichas);
  const tom = fichas.length === 0 ? "warning" : resumo.media < -0.005 ? "success" : resumo.media > 0.005 ? "warning" : "info";
  const Icone = tom === "success" ? CheckCircle2 : tom === "warning" ? AlertTriangle : Info;
  const comVolume = resultado.volume.fichasComVolume > 0;
  const fator = resultado.fator !== 1 ? ` (× ${resultado.fator.toLocaleString("pt-BR")})` : "";

  return (
    <div className="ri-resultado-corpo">
      <h3>{resultado.de.name} → {resultado.para.name}{fator}</h3>
      <div className={`ri-veredito ri-veredito--${tom}`}>
        <Icone size={18} aria-hidden="true" />
        <span>{fraseDoResultado(resultado)}</span>
      </div>
      <EconomiaNoMes volume={resultado.volume} temFichaDoSalao={fichas.some((f) => f.menu === "CARDAPIO")} />
      <dl className="ri-custos">
        <CustoDoLado rotulo="Sai" lado={resultado.de} />
        <CustoDoLado rotulo="Entra" lado={resultado.para} />
        <div className="ri-custos-fonte"><dt>Base</dt><dd>{TEXTO_DA_FONTE[resultado.fonteDoCusto]}</dd></div>
      </dl>

      {fichas.length > 0 && (
        <Table className="ri-tabela" aria-label="Custo por porção de cada ficha, antes e depois da troca">
          <Table.Head>
            <Table.Row>
              <Table.Th minWidth={220}>Ficha</Table.Th>
              <Table.Th>Cardápio</Table.Th>
              <Table.Th align="right">Custo por porção hoje</Table.Th>
              <Table.Th align="right">Com a troca</Table.Th>
              <Table.Th align="right">Diferença por porção</Table.Th>
              {comVolume && <Table.Th align="right" title="Porções vendidas no salão nos últimos 30 dias fechados">Vendidas em 30 dias</Table.Th>}
              {comVolume && <Table.Th align="right" title="Diferença por porção × porções vendidas">Por mês</Table.Th>}
            </Table.Row>
          </Table.Head>
          <Table.Body>
            {fichas.map((f) => {
              const sentido = sentidoDoEfeito(f.diferenca, 0.005);
              const variacao = f.custoAntes > 0 ? f.custoDepois / f.custoAntes - 1 : 0;
              return (
                <Table.Row key={`${f.dishId}-${f.menu}`}>
                  <Table.Td className="ri-titulo"><strong>{f.name}</strong></Table.Td>
                  <Table.Td data-label="Cardápio"><StatusBadge tone="neutral">{rotuloDoCardapio(f.menu)}</StatusBadge></Table.Td>
                  <Table.Td align="right" data-label="Hoje"><Money value={f.custoAntes} /></Table.Td>
                  <Table.Td align="right" data-label="Com a troca"><Money value={f.custoDepois} /></Table.Td>
                  <Table.Td align="right" data-label="Diferença">
                    {sentido === "igual" ? (
                      <span className="ri-efeito ri-efeito--igual">sem mudança</span>
                    ) : (
                      <span className={`ri-efeito ri-efeito--${sentido === "mais" ? "alta" : "queda"}`}>
                        {sentido === "menos" ? "economiza " : "custa "}<Money value={Math.abs(f.diferenca)} />{sentido === "mais" ? " a mais" : ""}{" "}
                        <small>({pct(variacao)})</small>
                      </span>
                    )}
                  </Table.Td>
                  {comVolume && <Table.Td align="right" data-label="Vendidas em 30 dias">{f.porcoesNoMes == null ? <span className="ri-efeito ri-efeito--igual" title={f.menu === "DELIVERY" ? "O delivery não tem venda por prato no ERP." : "Sem produto do PDV ligado a este prato."}>sem venda</span> : f.porcoesNoMes.toLocaleString("pt-BR", { maximumFractionDigits: 0 })}</Table.Td>}
                  {comVolume && <Table.Td align="right" data-label="Por mês"><EfeitoDoMes valor={f.efeitoNoMes} /></Table.Td>}
                </Table.Row>
              );
            })}
          </Table.Body>
        </Table>
      )}

      {ignoradas.length > 0 && (
        <details className="ri-ignoradas">
          <summary>{ignoradas.length} {ignoradas.length === 1 ? "ficha ficou" : "fichas ficaram"} fora da conta</summary>
          <ul>{ignoradas.map((i) => <li key={`${i.dishId}-${i.name}`}><strong>{i.name}</strong>: {i.motivo}</li>)}</ul>
        </details>
      )}
      <p className="ri-aviso">Prato que usa o insumo dentro de uma ficha de produção (uma massa, um molho) não é recalculado aqui.</p>
    </div>
  );
}
