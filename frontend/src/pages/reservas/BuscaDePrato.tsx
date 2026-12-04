// Busca de prato do cardápio para lançar no consumo.
import { useEffect, useState } from "react";

import { buscarPratos, type PratoEncontrado } from "../../api/reservations";
import { Money, TextField } from "../../design-system";
import { mensagemDe } from "./useCarga";

const ESPERA_MS = 300;
const MINIMO_DE_LETRAS = 2;

type Resultado = { termo: string; pratos: PratoEncontrado[]; erro: string | null };

export function BuscaDePrato({ onEscolher }: { onEscolher: (prato: PratoEncontrado) => void }) {
  const [texto, setTexto] = useState("");
  const [resultado, setResultado] = useState<Resultado | null>(null);
  const termo = texto.trim();

  useEffect(() => {
    if (termo.length < MINIMO_DE_LETRAS) return;
    const controle = new AbortController();
    const espera = setTimeout(() => {
      buscarPratos(termo, controle.signal).then(
        ({ items }) => { if (!controle.signal.aborted) setResultado({ termo, pratos: items, erro: null }); },
        (falha) => { if (!controle.signal.aborted) setResultado({ termo, pratos: [], erro: mensagemDe(falha, "Não consegui buscar.") }); },
      );
    }, ESPERA_MS);
    return () => { clearTimeout(espera); controle.abort(); };
  }, [termo]);

  const atual = resultado?.termo === termo ? resultado : null;
  const escolher = (prato: PratoEncontrado) => {
    onEscolher(prato);
    setTexto("");
    setResultado(null);
  };

  return (
    <div className="rs-busca">
      <TextField label="Buscar prato" type="search" autoComplete="off" maxLength={80} placeholder="Digite 2 letras ou mais"
        value={texto} onChange={(e) => setTexto(e.target.value)}
        onKeyDown={(e) => { if (e.key === "Enter") e.preventDefault(); }} />
      {atual?.erro && <p className="rs-aviso" role="alert">{atual.erro}</p>}
      {atual && !atual.erro && atual.pratos.length === 0 && <p className="rs-sub">Nenhum prato encontrado. Use “Item avulso”.</p>}
      {atual && atual.pratos.length > 0 && (
        <ul className="rs-achados">
          {atual.pratos.map((prato) => (
            <li key={prato.id}>
              <button type="button" onClick={() => escolher(prato)}>
                <span>{prato.name}</span>
                {prato.price === null ? <small>sem preço</small> : <Money value={prato.price} />}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
