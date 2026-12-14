import { Hourglass, KeyRound, Megaphone, ShieldMinus, Sparkles, UserCog, type LucideIcon } from "lucide-react";
import type { TipoDoAviso } from "../../api/avisos";

const ICONES: Record<TipoDoAviso, LucideIcon> = {
  MODULE_RELEASED: Sparkles,
  PERMISSION_GRANTED: KeyRound,
  PERMISSION_REVOKED: ShieldMinus,
  PROFILE_CHANGED: UserCog,
  ANNOUNCEMENT: Megaphone,
  DEADLINE: Hourglass
};

export function IconeDoAviso({ tipo }: { tipo: TipoDoAviso }) {
  const Icone = ICONES[tipo] ?? Megaphone;
  return (
    <span className={`avisos-icone avisos-icone-${tipo.toLowerCase().replace(/_/g, "-")}`} aria-hidden>
      <Icone size={18} strokeWidth={2} />
    </span>
  );
}
