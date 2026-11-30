import { useEffect, useState } from "react";
import { searchDishProducts, type DishProductSearchResult } from "../../../api/client";
import { TextField } from "../../../design-system";

type Props = {
  label: string;
  escolhido: { id: string; name: string } | null;
  onEscolher: (produto: { id: string; name: string } | null) => void;
};

const ESPERA_MS = 250;

/** Escolhe um insumo pelo nome: digita, aparece a lista do cadastro, clica. */
export function BuscaDeInsumo({ label, escolhido, onEscolher }: Props) {
  const [texto, setTexto] = useState("");
  const [resultados, setResultados] = useState<DishProductSearchResult[]>([]);
  const [falhou, setFalhou] = useState(false);

  useEffect(() => {
    if (escolhido || texto.trim().length < 2) { setResultados([]); return; }
    let ativo = true;
    const espera = setTimeout(() => {
      searchDishProducts(texto.trim())
        .then((r) => { if (ativo) { setResultados(r); setFalhou(false); } })
        .catch(() => { if (ativo) setFalhou(true); });
    }, ESPERA_MS);
    return () => { ativo = false; clearTimeout(espera); };
  }, [texto, escolhido]);

  if (escolhido) {
    return (
      <div className="ri-escolhido">
        <span className="ri-escolhido-rotulo">{label}</span>
        <strong>{escolhido.name}</strong>
        <button type="button" className="ri-link" onClick={() => { setTexto(""); onEscolher(null); }}>Trocar</button>
      </div>
    );
  }
  return (
    <div className="ri-busca">
      <TextField label={label} value={texto} onChange={(e) => setTexto(e.target.value)} placeholder="Digite o nome do insumo" autoComplete="off" />
      {falhou && <p className="ri-erro-curto" role="alert">Não foi possível buscar agora.</p>}
      {resultados.length > 0 && (
        <ul className="ri-resultados" aria-label={`Resultados para ${label}`}>
          {resultados.map((r) => (
            <li key={r.id}>
              <button type="button" onClick={() => { setResultados([]); onEscolher({ id: r.id, name: r.name }); }}>
                {r.name}<span className="ri-un">{r.unit ?? ""}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
