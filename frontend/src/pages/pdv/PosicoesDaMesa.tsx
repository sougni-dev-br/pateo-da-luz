/** Quantas posições a tela oferece no mínimo: o número de pessoas nem sempre é informado na abertura. */
const POSICOES_MINIMAS = 6;
const POSICOES_MAXIMAS = 20;

type Props = { pessoas: number; escolhida: number | null; aoEscolher: (posicao: number | null) => void };

/** Lugar de quem está pedindo: vale para os produtos tocados depois. */
export function PosicoesDaMesa({ pessoas, escolhida, aoEscolher }: Props) {
  const quantas = Math.min(POSICOES_MAXIMAS, Math.max(POSICOES_MINIMAS, pessoas));
  return (
    <div className="pdv-posicoes" role="group" aria-label="Posição na mesa">
      <button type="button" aria-pressed={escolhida === null} onClick={() => aoEscolher(null)}>Mesa toda</button>
      {Array.from({ length: quantas }, (_, i) => i + 1).map((n) => (
        <button key={n} type="button" aria-pressed={escolhida === n} onClick={() => aoEscolher(n)}>{n}</button>
      ))}
    </div>
  );
}
