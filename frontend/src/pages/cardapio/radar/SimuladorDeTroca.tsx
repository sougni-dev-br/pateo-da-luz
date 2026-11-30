import { useCallback, useEffect, useRef, useState } from "react";
import {
  getSimulacaoDeTroca, getSugestoesDeTroca,
  type SimulacaoDeTroca, type SugestaoDeTroca,
} from "../../../api/client";
import { Alert, Button, EmptyState, Money, TextField } from "../../../design-system";
import { BuscaDeInsumo } from "./BuscaDeInsumo";
import { lerFator, rotuloDaEconomia } from "./regrasDoRadar";

type Insumo = { id: string; name: string };
type Props = { inicial: Insumo | null };

export function SimuladorDeTroca({ inicial }: Props) {
  const [de, setDe] = useState<Insumo | null>(inicial);
  const [para, setPara] = useState<Insumo | null>(null);
  const [fatorTexto, setFatorTexto] = useState("1");
  const [sugestoes, setSugestoes] = useState<SugestaoDeTroca[]>([]);
  const [resultado, setResultado] = useState<SimulacaoDeTroca | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [calculando, setCalculando] = useState(false);
  const fator = lerFator(fatorTexto);
  // Cada simulação ganha um número; resposta de uma simulação antiga (clique rápido em outra sugestão, insumo trocado)
  // chega depois e é descartada, para a tabela nunca mostrar a troca errada.
  const ultimaSimulacao = useRef(0);

  // Trocou o insumo de origem (ou veio do Radar): o resultado e o substituto antigos não valem mais.
  useEffect(() => {
    ultimaSimulacao.current += 1;
    setPara(null); setResultado(null); setSugestoes([]); setErro(null); setCalculando(false);
    if (!de) return;
    let ativo = true;
    getSugestoesDeTroca(de.id)
      .then((r) => { if (ativo) setSugestoes(r.sugestoes); })
      .catch((e: unknown) => { if (ativo) setErro(e instanceof Error ? e.message : "Não foi possível carregar as sugestões."); });
    return () => { ativo = false; };
  }, [de]);

  const simular = useCallback((origem: Insumo, destino: Insumo, f: number) => {
    const numero = ++ultimaSimulacao.current;
    const vale = () => numero === ultimaSimulacao.current;
    setCalculando(true); setErro(null); setResultado(null);
    getSimulacaoDeTroca(origem.id, destino.id, f)
      .then((r) => { if (vale()) setResultado(r); })
      .catch((e: unknown) => { if (vale()) setErro(e instanceof Error ? e.message : "Não foi possível simular."); })
      .finally(() => { if (vale()) setCalculando(false); });
  }, []);

  const escolherSugestao = (s: SugestaoDeTroca) => {
    if (!de || fator == null) return;
    const destino = { id: s.produto.id, name: s.produto.name };
    setPara(destino);
    simular(de, destino, fator);
  };

  return (
    <div className="ri-simulador">
      <div className="ri-simulador-campos">
        <BuscaDeInsumo label="Insumo que sai" escolhido={de} onEscolher={setDe} />
        <BuscaDeInsumo label="Insumo que entra" escolhido={para} onEscolher={(p) => { ultimaSimulacao.current += 1; setPara(p); setResultado(null); setCalculando(false); }} />
        <TextField
          label="Quantidade do substituto"
          hint="1 = mesma quantidade; 1,2 = leva 20% a mais"
          value={fatorTexto}
          // O resultado na tela é do fator antigo: some até simular de novo.
          onChange={(e) => { ultimaSimulacao.current += 1; setFatorTexto(e.target.value); setResultado(null); setCalculando(false); }}
          error={fator == null ? "Use um número entre 0,2 e 5" : undefined}
          inputMode="decimal"
        />
        <Button disabled={!de || !para || fator == null || calculando} onClick={() => de && para && fator != null && simular(de, para, fator)}>
          {calculando ? "Calculando…" : "Simular"}
        </Button>
      </div>

      {erro && <Alert tone="error">{erro}</Alert>}

      {de && sugestoes.length > 0 && (
        <section className="ri-sugestoes" aria-label="Sugestões de troca">
          <h3>Sugestões para testar na cozinha</h3>
          <ul>
            {sugestoes.map((s) => (
              <li key={s.produto.id}>
                <div>
                  <strong>{s.produto.name}</strong>
                  <span className="ri-un"> <Money value={s.produto.averageCost} />/{s.produto.unit ?? "un"}</span>
                  {s.economia != null && (
                    <span className={s.economia > 0 ? "ri-economia" : "ri-sem-economia"}>
                      {" "}{rotuloDaEconomia(s.economia)}
                    </span>
                  )}
                  <p>{s.nota}</p>
                </div>
                <button type="button" className="ri-link" onClick={() => escolherSugestao(s)} disabled={fator == null || calculando}>Simular</button>
              </li>
            ))}
          </ul>
          <p className="ri-aviso">Pontos de partida: cada troca muda textura, tempo de preparo e sabor. Teste antes de colocar no buffet.</p>
        </section>
      )}

      {resultado && <ResultadoDaSimulacao resultado={resultado} />}
      {resultado && <p className="ri-aviso">Prato que usa o insumo dentro de uma ficha de produção (uma massa, um molho) não é recalculado aqui.</p>}
      {!resultado && !de && <EmptyState title="Escolha um insumo" description="Veja quanto muda o custo de cada ficha se um insumo caro sair e outro entrar." />}
    </div>
  );
}

function ResultadoDaSimulacao({ resultado }: { resultado: SimulacaoDeTroca }) {
  const { fichas, ignoradas } = resultado;
  return (
    <section aria-label="Resultado da simulação" className="ri-resultado">
      <h3>{resultado.de.name} → {resultado.para.name}{resultado.fator !== 1 ? ` (× ${resultado.fator.toLocaleString("pt-BR")})` : ""}</h3>
      {fichas.length === 0 ? (
        <Alert tone="warning">Nenhuma ficha pôde ser calculada com essa troca.</Alert>
      ) : (
        <div className="ri-tabela-rolagem">
          <table className="ri-tabela">
            <thead>
              <tr>
                <th scope="col">Ficha</th>
                <th scope="col" className="ri-num">Custo por porção hoje</th>
                <th scope="col" className="ri-num">Com a troca</th>
                <th scope="col" className="ri-num">Diferença</th>
              </tr>
            </thead>
            <tbody>
              {fichas.map((f) => (
                <tr key={`${f.dishId}-${f.menu}`}>
                  <th scope="row" className="ri-nome">{f.name}</th>
                  <td className="ri-num"><Money value={f.custoAntes} /></td>
                  <td className="ri-num"><Money value={f.custoDepois} /></td>
                  <td className={`ri-num ri-efeito ri-efeito--${f.diferenca > 0 ? "alta" : "queda"}`}><Money value={f.diferenca} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {ignoradas.length > 0 && (
        <details className="ri-ignoradas">
          <summary>{ignoradas.length} ficha(s) fora da conta</summary>
          <ul>{ignoradas.map((i) => <li key={`${i.dishId}-${i.name}`}><strong>{i.name}</strong>: {i.motivo}</li>)}</ul>
        </details>
      )}
    </section>
  );
}
