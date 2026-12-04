import { useEffect, useState } from "react";
import { primeiroNome, saudacaoDoHorario } from "../../lib/saudacao";
import "./Saudacao.css";

const INTERVALO_DE_ATUALIZACAO_MS = 60_000;

export type SaudacaoProps = {
  /** Nome completo do usuário logado. */
  nome: string;
  /** "topbar" fica na barra do computador; "faixa" é a versão do celular. */
  variante?: "topbar" | "faixa";
};

export function Saudacao({ nome, variante = "topbar" }: SaudacaoProps) {
  const [saudacao, setSaudacao] = useState(() => saudacaoDoHorario(new Date()));

  // A aba costuma ficar aberta o dia todo: a saudação acompanha o relógio.
  useEffect(() => {
    const atualizar = () => setSaudacao(saudacaoDoHorario(new Date()));
    const timer = window.setInterval(atualizar, INTERVALO_DE_ATUALIZACAO_MS);
    document.addEventListener("visibilitychange", atualizar);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", atualizar);
    };
  }, []);

  const curto = primeiroNome(nome);

  return (
    <div className={`ds-saudacao ds-saudacao--${variante}`}>
      <strong className="ds-saudacao-titulo">{curto ? `${saudacao}, ${curto}!` : `${saudacao}!`}</strong>
      <span className="ds-saudacao-aviso">
        Seja bem-vindo ao ERP interno do Pateo da Luz. Use com responsabilidade.
      </span>
    </div>
  );
}
