import { RefreshCw } from "lucide-react";
import { useEffect, useId, useState, type ReactNode } from "react";
import { IconButton } from "../../design-system";
import { ATALHOS, atalhosDoPeriodo, ehMes, nomeDoPeriodo, periodoDoAtalho, problemaDoPeriodo, type Periodo } from "./periodo";

type Props = {
  periodo: Periodo;
  mesAtual: string;
  carregando: boolean;
  atualizadoEm: Date | null;
  onChange: (p: Periodo) => void;
  onRefresh: () => void;
  actions?: ReactNode;
};

const hora = (d: Date) => d.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });

/**
 * Cabeçalho do modo período: atalhos (últimos 3/6/12 meses, este ano, ano passado) e o "de/até" livre.
 * Os campos guardam o que está sendo digitado; o período só muda (e a tela só consulta) quando os dois
 * meses formam um período válido, e o motivo aparece embaixo quando não formam.
 */
export function FiltroDoPeriodo({ periodo, mesAtual, carregando, atualizadoEm, onChange, onRefresh, actions }: Props) {
  const idDe = useId();
  const idAte = useId();
  const idErro = useId();
  const [rascunho, setRascunho] = useState(periodo);
  useEffect(() => setRascunho(periodo), [periodo.de, periodo.ate]); // eslint-disable-line react-hooks/exhaustive-deps
  const problema = ehMes(rascunho.de) && ehMes(rascunho.ate) ? problemaDoPeriodo(rascunho, mesAtual) : "Escolha o mês inicial e o final.";
  const ativos = atalhosDoPeriodo(periodo, mesAtual);

  const mudar = (campo: keyof Periodo, valor: string) => {
    const novo = { ...rascunho, [campo]: valor };
    setRascunho(novo);
    if (ehMes(novo.de) && ehMes(novo.ate) && !problemaDoPeriodo(novo, mesAtual)) onChange(novo);
  };

  return (
    <header className="dash-period mt-filtro">
      <div className="dash-period-titles">
        <p className="dash-eyebrow">Metas de CMV · período</p>
        <h1 className="dash-period-title">{nomeDoPeriodo(periodo)}</h1>
        <p className="dash-period-status">
          {periodo.ate === mesAtual ? "O mês atual entra até hoje" : "Meses encerrados"}
          {atualizadoEm && <span className="dash-period-updated">· atualizado às {hora(atualizadoEm)}</span>}
        </p>
      </div>

      <div className="dash-period-controls mt-filtro-controles">
        <div className="mt-atalhos" role="group" aria-label="Atalhos de período">
          {ATALHOS.map((a) => (
            <button key={a.id} type="button" className="mt-atalho-periodo" aria-pressed={ativos.includes(a.id)} onClick={() => onChange(periodoDoAtalho(a.id, mesAtual))}>
              {a.rotulo}
            </button>
          ))}
        </div>
        <div className="mt-de-ate" role="group" aria-label="Período escolhido à mão">
          <label htmlFor={idDe}>De</label>
          <input id={idDe} type="month" value={rascunho.de} max={mesAtual} aria-invalid={Boolean(problema)} aria-describedby={problema ? idErro : undefined} onChange={(e) => mudar("de", e.target.value)} />
          <label htmlFor={idAte}>até</label>
          <input id={idAte} type="month" value={rascunho.ate} max={mesAtual} aria-invalid={Boolean(problema)} aria-describedby={problema ? idErro : undefined} onChange={(e) => mudar("ate", e.target.value)} />
        </div>
        <IconButton icon={<RefreshCw size={16} className={carregando ? "spin" : ""} />} label="Atualizar" onClick={onRefresh} />
        {actions}
      </div>
      {problema && <p id={idErro} className="mt-filtro-erro" role="alert">{problema}</p>}
    </header>
  );
}
