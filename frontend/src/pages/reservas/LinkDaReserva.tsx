import { Link } from "react-router-dom";

import type { ReservaDaAgenda } from "../../api/reservations";

export const LinkDaReserva = ({ r }: { r: ReservaDaAgenda }) => (
  <Link className="rs-abrir" to={`/reservas/${encodeURIComponent(r.id)}`}>{r.customer.name}</Link>
);
