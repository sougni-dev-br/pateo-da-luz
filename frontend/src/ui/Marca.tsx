import "./base";
import "./Marca.css";

const FAISCA = "M50 16C53 40 60 47 84 50C60 53 53 60 50 84C47 60 40 53 16 50C40 47 47 40 50 16Z";
const FAISCA_MENOR = "M76 14C77 21 79 23 86 24C79 25 77 27 76 34C75 27 73 25 66 24C73 23 75 21 76 14Z";
/** Em tamanho pequeno: sem a faísca menor e com a maior mais gorda. */
const FAISCA_PEQUENA = "M50 12C54 40 60 46 88 50C60 54 54 60 50 88C46 60 40 54 12 50C40 46 46 40 50 12Z";

export function Simbolo({ tamanho = 36, rotulo }: { tamanho?: number; rotulo?: string }) {
  const pequeno = tamanho < 40;
  return (
    <svg
      className="sh-simbolo" width={tamanho} height={tamanho} viewBox="0 0 100 100"
      {...(rotulo ? { role: "img", "aria-label": rotulo } : { "aria-hidden": true })}
    >
      <rect width="100" height="100" rx="24" />
      <path d={pequeno ? FAISCA_PEQUENA : FAISCA} />
      {!pequeno && <path d={FAISCA_MENOR} />}
    </svg>
  );
}

export function Logotipo({ tamanho = 48 }: { tamanho?: number }) {
  return (
    <span className="sh-logotipo" role="img" aria-label="Shine PDV">
      <Simbolo tamanho={tamanho} />
      <span className="sh-logotipo__nome" style={{ fontSize: Math.round(tamanho * 0.84) }} aria-hidden>shine</span>
      <span className="sh-logotipo__selo" aria-hidden>PDV</span>
    </span>
  );
}
