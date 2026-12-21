import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, test, vi } from "vitest";
import type { PeriodoFerias } from "../../../../api/client";
import { FormularioFerias } from "../FormularioFerias";

// Registrar a data REAL de quem já saiu (a escala mostra que saiu) não é bloqueado pela regra do art. 134, § 3º da CLT:
// ela vale para combinar datas futuras. Escala 5×2: repouso no domingo e na segunda, como no Pateo em dezembro/2026.
const periodo: PeriodoFerias = {
  aquisitivoInicio: "2025-08-05", aquisitivoFim: "2026-08-04", limiteInicioGozo: "2027-07-06", fimConcessivo: "2027-08-04",
  diasDireito: 30, diasGozados: 0, diasProgramados: 30, diasAbono: 0, diasPendentes: 0,
  situacao: "PROGRAMADA", nivel: "ok", diasParaLimite: 200, diasParaCompletar: null, foraDoPrazo: false, doHistorico: false, programacoes: [],
};
const inicial = { id: "g1", aquisitivoInicio: "2025-08-05", gozoInicio: "2026-12-28", gozoFim: "2027-01-26", dias: 30, diasAbono: 0, status: "PROGRAMADA" as const, observacao: null, passouDaData: false };
const regras = { hoje: "2026-12-21", feriados: {}, repousos: [0, 1], repousoPelaEscala: true };

const abrir = () => {
  const onSalvar = vi.fn();
  render(<FormularioFerias nome="Ana Exemplo" periodo={periodo} inicial={inicial} regras={regras} salvando={false} erro={null} onSalvar={onSalvar} onCancelar={() => undefined} />);
  return { onSalvar, campo: screen.getByLabelText(/Início das férias/i) };
};

describe("FormularioFerias — dia de início vedado só vale para o que ainda vai acontecer", () => {
  test("segunda-feira de hoje (21/12): é o dia em que a pessoa de fato saiu, não bloqueia", () => {
    const { campo } = abrir();
    fireEvent.change(campo, { target: { value: "2026-12-21" } });
    expect(screen.queryByText(/Não pode começar em/)).toBeNull();
  });

  test("data que já passou também não bloqueia", () => {
    const { campo } = abrir();
    fireEvent.change(campo, { target: { value: "2026-12-14" } }); // segunda passada
    expect(screen.queryByText(/Não pode começar em/)).toBeNull();
  });

  test("data futura em dia de repouso continua bloqueada, com o próximo dia permitido", () => {
    const { campo } = abrir();
    fireEvent.change(campo, { target: { value: "2026-12-28" } }); // segunda futura
    fireEvent.change(campo, { target: { value: "2027-01-04" } }); // outra segunda, futura
    expect(screen.getByText(/Não pode começar em segunda-feira, 04\/01\/2027/)).toBeInTheDocument();
    expect(screen.getByText(/Próximo dia permitido/)).toBeInTheDocument();
  });
});
