import { useState, type FormEvent } from "react";

import { Botao, Campo, Painel } from "../../ui";

const TOQUE_DIRETO = Array.from({ length: 12 }, (_v, i) => i + 1);
const MAXIMO = 99;

/** Perguntado quando a conta é pedida (relatórios: é o número de clientes). "Não sei" segue sem inventar número. */
export function PessoasDaConta({ aberta, aoResponder, aoFechar }: {
  aberta: boolean;
  aoResponder: (pessoas: number | null) => void;
  aoFechar: () => void;
}) {
  return (
    <Painel aberta={aberta} aoFechar={aoFechar} titulo="Quantas pessoas?">
      <Resposta aoResponder={aoResponder} />
    </Painel>
  );
}

// Componente próprio: o campo "outro número" começa vazio a cada pergunta.
function Resposta({ aoResponder }: { aoResponder: (pessoas: number | null) => void }) {
  const [outro, setOutro] = useState("");
  const numero = Number(outro);
  const vale = Number.isInteger(numero) && numero >= 1 && numero <= MAXIMO;
  const confirmar = (e: FormEvent) => { e.preventDefault(); if (vale) aoResponder(numero); };
  return (
    // O foco começa fora dos botões: um Enter por reflexo não pode gravar um número que ninguém disse.
    <div className="sh-pessoas" tabIndex={-1} data-foco-inicial>
      <div className="sh-pessoas__grade">
        {TOQUE_DIRETO.map((n) => (
          <Botao key={n} variante="secundario" tamanho="xg" aria-label={`${n} ${n === 1 ? "pessoa" : "pessoas"}`} onClick={() => aoResponder(n)}>{n}</Botao>
        ))}
      </div>
      <form className="sh-pessoas__outro" onSubmit={confirmar}>
        <Campo rotulo="Outro número" inputMode="numeric" value={outro} onChange={(e) => setOutro(e.target.value.replace(/\D/g, "").slice(0, 2))} />
        <Botao type="submit" disabled={!vale}>Confirmar</Botao>
      </form>
      <Botao variante="fantasma" cheio onClick={() => aoResponder(null)}>Não sei</Botao>
    </div>
  );
}
