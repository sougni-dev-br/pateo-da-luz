import { CloudOff, FileClock, Globe, ShieldAlert, ShieldCheck } from "lucide-react";
import "./base";
import "./ChipStatus.css";

export type SituacaoDaLoja = "internet-ok" | "sefaz-ok" | "sem-internet" | "contingencia" | "sefaz-fora";

const CHIPS = {
  "internet-ok": { tom: "ok", Icone: Globe, texto: "Internet ok" },
  "sefaz-ok": { tom: "ok", Icone: ShieldCheck, texto: "SEFAZ ok" },
  "sem-internet": { tom: "aviso", Icone: CloudOff, texto: "Sem internet" },
  "contingencia": { tom: "aviso", Icone: FileClock, texto: "Contingência" },
  "sefaz-fora": { tom: "erro", Icone: ShieldAlert, texto: "SEFAZ fora do ar" }
} as const;

export function ChipStatus({ situacao, naFila }: { situacao: SituacaoDaLoja; naFila?: number }) {
  const { tom, Icone, texto } = CHIPS[situacao];
  return (
    <span className={`sh-chip sh-chip--${tom}`}>
      <Icone size={16} aria-hidden />
      {situacao === "contingencia" && naFila !== undefined ? `${texto} · ${naFila} na fila` : texto}
    </span>
  );
}
