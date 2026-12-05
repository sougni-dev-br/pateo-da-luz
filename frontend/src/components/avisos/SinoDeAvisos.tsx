import { Bell } from "lucide-react";
import { textoDoSelo } from "../../lib/avisos";
import "./avisos.css";

type Props = { total: number; onClick: () => void; className?: string };

export function SinoDeAvisos({ total, onClick, className }: Props) {
  const selo = textoDoSelo(total);
  const rotulo = selo ? `Avisos, ${selo} não lidos` : "Avisos";
  return (
    <button
      type="button"
      className={["avisos-sino", className].filter(Boolean).join(" ")}
      aria-label={rotulo}
      aria-haspopup="dialog"
      title={rotulo}
      onClick={onClick}
    >
      <Bell size={18} strokeWidth={2} aria-hidden />
      {selo && <span className="avisos-sino-selo" aria-hidden>{selo}</span>}
    </button>
  );
}
