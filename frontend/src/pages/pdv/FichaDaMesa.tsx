type Props = { valor: string; de: number; ate: number; aoMudar: (valor: string) => void };

/** A ficha digitada vale? Vazio é "sem ficha". */
export const fichaForaDaFaixa = (valor: string, de: number, ate: number) => valor !== "" && !(Number(valor) >= de && Number(valor) <= ate);

/** Ficha de quem está pedindo, numa mesa que paga junto: vale para os produtos tocados depois. */
export function FichaDaMesa({ valor, de, ate, aoMudar }: Props) {
  return (
    <label className="pdv-campo pdv-ficha">
      <span>Ficha nº</span>
      <input value={valor} inputMode="numeric" maxLength={4} autoComplete="off" placeholder="Mesa toda"
        onChange={(e) => aoMudar(e.target.value.replace(/\D/g, "").slice(0, 4))} />
      {fichaForaDaFaixa(valor, de, ate) && <small role="alert">As fichas vão de {de} a {ate}.</small>}
    </label>
  );
}
