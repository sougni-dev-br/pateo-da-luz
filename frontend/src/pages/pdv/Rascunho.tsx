import { Minus, Plus, Trash2 } from "lucide-react";
import { useEffect, useRef } from "react";

import type { ModificadorDoCatalogo, ProdutoDoCatalogo } from "../../api/pdv";
import { Button, ObservacaoExpansivel } from "../../design-system";
import { centavos, reais } from "../../lib/dinheiro";

export type LinhaDoRascunho = {
  /** Identidade da linha na tela (não muda). */
  chave: string;
  /** Idempotência no servidor: muda sempre que a linha muda. */
  clientId: string;
  produto: ProdutoDoCatalogo;
  quantidade: number;
  modificadorIds: string[];
  observacao: string;
  /** Lugar na mesa de quem pediu. */
  posicao?: number | null;
  /** Ficha de quem pediu, em mesa que paga junto. */
  ficha?: number | null;
};

export const modificadoresDo = (produto: ProdutoDoCatalogo, todos: ModificadorDoCatalogo[]) =>
  todos.filter((m) => m.produtoId === produto.id || m.categoriaId === produto.categoriaId);

/** Prévia do valor da linha, em centavos (o backend recalcula com o preço vigente). */
export function valorDaLinha(linha: LinhaDoRascunho, todos: ModificadorDoCatalogo[]) {
  const adicionais = todos.filter((m) => linha.modificadorIds.includes(m.id)).reduce((s, m) => s + centavos(m.precoAdicional), 0);
  // Por quilo: preço × kg, meio para cima (kg com 3 casas → milésimos inteiros, sem float).
  const milesimos = Math.round(linha.quantidade * 1000);
  return Math.floor(((centavos(linha.produto.preco) + adicionais) * milesimos + 500) / 1000);
}

type Props = {
  linhas: LinhaDoRascunho[];
  modificadores: ModificadorDoCatalogo[];
  enviando: boolean;
  aoMudar: (chave: string, mudanca: Partial<LinhaDoRascunho>) => void;
  aoRemover: (chave: string) => void;
  aoLancar: () => void;
};

export function Rascunho({ linhas, modificadores, enviando, aoMudar, aoRemover, aoLancar }: Props) {
  const rodapeRef = useRef<HTMLDivElement>(null);
  const quantasAntes = useRef(linhas.length);
  // Linha nova entra abaixo do catálogo: em tela baixa ficaria fora da vista, sem o botão de lançar.
  useEffect(() => {
    if (linhas.length > quantasAntes.current) rodapeRef.current?.scrollIntoView?.({ block: "nearest" });
    quantasAntes.current = linhas.length;
  }, [linhas.length]);
  if (linhas.length === 0) return null;
  const total = linhas.reduce((s, l) => s + valorDaLinha(l, modificadores), 0);
  return (
    <section className="pdv-rascunho" aria-label="Itens a lançar">
      <ul>
        {linhas.map((linha) => {
          const opcoes = modificadoresDo(linha.produto, modificadores);
          return (
            <li key={linha.chave} className="pdv-rascunho-linha">
              <div className="pdv-rascunho-topo">
                <strong>{linha.produto.nome}{linha.posicao ? <small className="pdv-rascunho-posicao">Posição {linha.posicao}</small> : null}{linha.ficha ? <small className="pdv-rascunho-posicao">Ficha {linha.ficha}</small> : null}</strong>
                {linha.produto.tipo === "PESO" ? (
                  <label className="pdv-peso">
                    <span className="sr-only">Peso de {linha.produto.nome} em kg</span>
                    <input type="text" inputMode="decimal" placeholder="0,000" autoFocus defaultValue={linha.quantidade > 0 ? String(linha.quantidade).replace(".", ",") : ""}
                      onChange={(e) => { const kg = Number(e.target.value.replace(",", ".")); aoMudar(linha.chave, { quantidade: Number.isFinite(kg) && kg > 0 ? Math.round(kg * 1000) / 1000 : 0 }); }} />
                    <span aria-hidden>kg</span>
                  </label>
                ) : (
                  <div className="pdv-contador" role="group" aria-label={`Quantidade de ${linha.produto.nome}`}>
                    <button type="button" aria-label="Diminuir" disabled={linha.quantidade <= 1} onClick={() => aoMudar(linha.chave, { quantidade: linha.quantidade - 1 })}><Minus size={14} aria-hidden /></button>
                    <output aria-live="polite">{linha.quantidade}</output>
                    <button type="button" aria-label="Aumentar" onClick={() => aoMudar(linha.chave, { quantidade: Math.min(999, linha.quantidade + 1) })}><Plus size={14} aria-hidden /></button>
                  </div>
                )}
                <span className="pdv-num">{reais(valorDaLinha(linha, modificadores))}</span>
                <button type="button" className="pdv-icone" aria-label={`Tirar ${linha.produto.nome}`} onClick={() => aoRemover(linha.chave)}><Trash2 size={15} aria-hidden /></button>
              </div>
              {opcoes.length > 0 && (
                <div className="pdv-modificadores" role="group" aria-label="Modificadores">
                  {opcoes.map((m) => {
                    const marcado = linha.modificadorIds.includes(m.id);
                    return (
                      <button key={m.id} type="button" aria-pressed={marcado}
                        onClick={() => aoMudar(linha.chave, { modificadorIds: marcado ? linha.modificadorIds.filter((x) => x !== m.id) : [...linha.modificadorIds, m.id] })}>
                        {m.descricao}{centavos(m.precoAdicional) > 0 ? ` +${reais(m.precoAdicional)}` : ""}
                      </button>
                    );
                  })}
                </div>
              )}
              <ObservacaoExpansivel value={linha.observacao} onChange={(v) => aoMudar(linha.chave, { observacao: v })} placeholder="Ex.: sem sal, ao ponto" />
            </li>
          );
        })}
      </ul>
      <div className="pdv-rascunho-rodape" ref={rodapeRef}>
        <span>{linhas.length} linha(s) · {reais(total)}</span>
        <Button onClick={aoLancar} disabled={enviando}>{enviando ? "Lançando…" : "Lançar na conta (Enter)"}</Button>
      </div>
    </section>
  );
}
