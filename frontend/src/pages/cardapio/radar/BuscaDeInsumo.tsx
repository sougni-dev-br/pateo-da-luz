import { forwardRef, useEffect, useId, useImperativeHandle, useRef, useState, type KeyboardEvent } from "react";
import { Search, X } from "lucide-react";
import { searchDishProducts, type DishProductSearchResult } from "../../../api/client";
import { Money } from "../../../design-system";
import { porUnidade } from "./regrasDoRadar";

export type Insumo = { id: string; name: string };

type Props = {
  /** Título do passo ("Insumo que sai"). */
  label: string;
  escolhido: Insumo | null;
  onEscolher: (produto: Insumo | null) => void;
  /** O insumo do outro lado da troca: não aparece na lista (trocar algo por ele mesmo não diz nada). */
  excluirId?: string;
  dica?: string;
};

export type BuscaDeInsumoRef = { focar: () => void };

const ESPERA_MS = 250;
const MIN_LETRAS = 2;

/**
 * Escolhe um insumo pelo nome (combobox WAI-ARIA): digita, setas percorrem, Enter escolhe, Esc fecha.
 * Escolhido, vira um cartão com "Trocar".
 */
export const BuscaDeInsumo = forwardRef<BuscaDeInsumoRef, Props>(function BuscaDeInsumo(
  { label, escolhido, onEscolher, excluirId, dica },
  ref,
) {
  const id = useId();
  const campo = useRef<HTMLInputElement>(null);
  const botaoTrocar = useRef<HTMLButtonElement>(null);
  const [texto, setTexto] = useState("");
  const [resultados, setResultados] = useState<DishProductSearchResult[]>([]);
  const [estado, setEstado] = useState<"ocioso" | "buscando" | "pronto" | "falhou">("ocioso");
  const [aberta, setAberta] = useState(false);
  const [ativo, setAtivo] = useState(-1);

  useImperativeHandle(ref, () => ({ focar: () => (campo.current ?? botaoTrocar.current)?.focus() }), []);

  // `escolhido` vem do endereço (objeto novo a cada renderização): o efeito depende só de haver um escolhido.
  const temEscolhido = escolhido != null;
  useEffect(() => {
    const termo = texto.trim();
    if (temEscolhido || termo.length < MIN_LETRAS) {
      // Sem trocar a referência quando já está vazio: um array novo a cada vez faria o componente renderizar sem fim.
      setResultados((atual) => (atual.length === 0 ? atual : []));
      setEstado("ocioso");
      return;
    }
    let vale = true;
    setEstado("buscando");
    setAtivo(-1);
    const espera = setTimeout(() => {
      searchDishProducts(termo)
        .then((r) => { if (vale) { setResultados(r.filter((p) => p.id !== excluirId)); setEstado("pronto"); setAtivo(-1); } })
        .catch(() => { if (vale) { setResultados([]); setEstado("falhou"); } });
    }, ESPERA_MS);
    return () => { vale = false; clearTimeout(espera); };
  }, [texto, temEscolhido, excluirId]);

  const escolher = (p: DishProductSearchResult) => {
    setAberta(false);
    setTexto("");
    onEscolher({ id: p.id, name: p.name });
  };

  const aoTeclar = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "ArrowDown") { e.preventDefault(); setAberta(true); setAtivo((i) => Math.min(i + 1, resultados.length - 1)); }
    else if (e.key === "ArrowUp") { e.preventDefault(); setAtivo((i) => Math.max(i - 1, 0)); }
    // Só escolhe o que está na tela: durante a busca a lista mostra "Buscando…" e os resultados antigos não valem.
    else if (e.key === "Enter" && aberta && estado === "pronto" && ativo >= 0 && resultados[ativo]) { e.preventDefault(); escolher(resultados[ativo]!); }
    else if (e.key === "Escape") { if (aberta) { e.preventDefault(); setAberta(false); } else setTexto(""); }
  };

  if (escolhido) {
    return (
      <div className="ri-passo ri-passo--feito">
        <span className="ri-passo-rotulo">{label}</span>
        <div className="ri-escolhido">
          <strong>{escolhido.name}</strong>
          <button
            ref={botaoTrocar}
            type="button"
            className="ri-link"
            onClick={() => { onEscolher(null); requestAnimationFrame(() => campo.current?.focus()); }}
            aria-label={`Trocar ${label.replace(/^\d+\.\s*/, "").toLowerCase()}`}
          >
            Trocar
          </button>
        </div>
      </div>
    );
  }

  const lista = `${id}-lista`;
  const mostraLista = aberta && texto.trim().length >= MIN_LETRAS && estado !== "ocioso";
  return (
    <div className="ri-passo">
      <label className="ri-passo-rotulo" htmlFor={`${id}-campo`}>{label}</label>
      <div className="ri-busca">
        <Search size={16} aria-hidden="true" />
        <input
          ref={campo}
          id={`${id}-campo`}
          type="search"
          role="combobox"
          aria-expanded={mostraLista}
          aria-controls={lista}
          aria-autocomplete="list"
          aria-activedescendant={mostraLista && estado === "pronto" && ativo >= 0 ? `${id}-op-${ativo}` : undefined}
          aria-describedby={dica ? `${id}-dica` : undefined}
          value={texto}
          placeholder="Digite o nome (ex.: salmão)"
          autoComplete="off"
          onChange={(e) => { setTexto(e.target.value); setAberta(true); }}
          onFocus={() => setAberta(true)}
          // Sai do campo: fecha a lista. O atraso deixa o clique numa opção chegar antes.
          onBlur={() => setTimeout(() => setAberta(false), 120)}
          onKeyDown={aoTeclar}
        />
        {texto && (
          <button type="button" className="ri-busca-limpar" aria-label={`Limpar ${label.toLowerCase()}`} onClick={() => { setTexto(""); campo.current?.focus(); }}>
            <X size={15} />
          </button>
        )}
      </div>
      {dica && <small id={`${id}-dica`} className="ri-passo-dica">{dica}</small>}
      {mostraLista && (
        <ul id={lista} className="ri-resultados" role="listbox" aria-label={`Insumos para ${label.toLowerCase()}`}>
          {estado === "buscando" && <li className="ri-resultados-aviso" role="presentation">Buscando…</li>}
          {estado === "falhou" && <li className="ri-resultados-aviso ri-resultados-aviso--erro" role="presentation">Não foi possível buscar agora.</li>}
          {estado === "pronto" && resultados.length === 0 && <li className="ri-resultados-aviso" role="presentation">Nenhum insumo encontrado.</li>}
          {estado === "pronto" && resultados.map((r, i) => (
            <li
              key={r.id}
              id={`${id}-op-${i}`}
              role="option"
              aria-selected={i === ativo}
              className={i === ativo ? "ri-opcao ri-opcao--ativa" : "ri-opcao"}
              onMouseDown={(e) => e.preventDefault()}
              onMouseEnter={() => setAtivo(i)}
              onClick={() => escolher(r)}
            >
              <span>{r.name}</span>
              <span className="ri-opcao-custo">
                {r.averageCost > 0 ? <><Money value={r.averageCost} />{porUnidade(r.unit)}</> : "sem custo"}
              </span>
            </li>
          ))}
        </ul>
      )}
      <span className="ri-so-leitor" aria-live="polite">
        {mostraLista && estado === "pronto" ? `${resultados.length} insumos encontrados` : ""}
      </span>
    </div>
  );
});
