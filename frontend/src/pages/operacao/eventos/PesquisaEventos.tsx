import { useEffect, useState } from "react";
import { ChevronDown, ChevronUp } from "lucide-react";
import { searchEvents, type EventSearchResult, type EventShiftTotal } from "../../../api/client";
import { Alert, Button, EmptyState } from "../../../design-system";
import { Coligacao } from "./Coligacao";
import { ComparativoEdicoes } from "./ComparativoEdicoes";
import { ORIGEM, centavos, dataBr, hojeIso, quando, reais } from "./formato";
import { TabelaDias } from "./TabelaDias";

const ESPERA_DA_DIGITACAO_MS = 300;

export const pesquisaPronta = (termo: string, ano: string) => termo.trim().length >= 2 || ano !== "";

type Props = {
  termo: string;
  ano: string;
  podeEditar: boolean;
  onAbrir: (seriesId: string) => void;
};

type Resposta = { total: number; resultados: EventSearchResult[] };

// Responde as perguntas da operação sobre um evento: quando foi, por quantos dias, como foi o
// almoço e o jantar, e quem mais estava no prédio. Um cartão por vez que o evento aconteceu.
export function PesquisaEventos({ termo, ano, podeEditar, onAbrir }: Props) {
  const [resposta, setResposta] = useState<Resposta | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [versao, setVersao] = useState(0);
  const pronta = pesquisaPronta(termo, ano);
  // Outra pesquisa limpa a tela; recarregar depois de marcar coligação não.
  useEffect(() => { setResposta(null); }, [termo, ano]);

  useEffect(() => {
    setErro(null);
    if (!pronta) return;
    let vale = true;
    const espera = setTimeout(() => {
      searchEvents(termo.trim(), ano ? Number(ano) : undefined)
        .then((r) => { if (vale) setResposta(r); })
        .catch((x) => { if (vale) setErro(x instanceof Error ? x.message : "Não foi possível pesquisar."); });
    }, ESPERA_DA_DIGITACAO_MS);
    return () => { vale = false; clearTimeout(espera); };
  }, [termo, ano, pronta, versao]);

  if (!pronta) return <EmptyState title="Pesquise um evento" description="Digite ao menos 2 letras do nome do evento ou do organizador, ou escolha um ano." />;
  if (erro) return <Alert tone="error">{erro}</Alert>;
  if (!resposta) return <p className="evt-carregando">Pesquisando…</p>;
  if (resposta.total === 0) return <EmptyState title="Nenhum evento encontrado" description="Tente outra palavra do nome ou outro ano." />;

  const { total, resultados } = resposta;
  return (
    <div className="evt-lista">
      <p className="evt-contagem" role="status">
        {total} {total === 1 ? "vez encontrada" : "vezes encontradas"} · mais recentes primeiro
        {total > resultados.length ? ` · mostrando ${resultados.length}, refine pelo nome ou pelo ano` : ""}
      </p>
      <p className="evt-contagem">Pessoas e valores são do restaurante inteiro nos dias do evento, sem os 10%.</p>
      {porEvento(resultados).map((edicoes) => {
        const cartao = (r: EventSearchResult, aberto: boolean) => (
          <Resultado key={r.editionId} r={r} abertoNoInicio={aberto} podeEditar={podeEditar} onAbrir={onAbrir} onMudou={() => setVersao((v) => v + 1)} />
        );
        return edicoes.length === 1
          ? cartao(edicoes[0], resultados.length === 1)
          : <ComparativoEdicoes key={edicoes[0].seriesId} edicoes={edicoes} cartao={cartao} />;
      })}
    </div>
  );
}

/** As vezes de um mesmo evento ficam juntas, na ordem em que o evento apareceu. */
function porEvento(resultados: EventSearchResult[]): EventSearchResult[][] {
  const grupos = new Map<string, EventSearchResult[]>();
  for (const r of resultados) grupos.set(r.seriesId, [...(grupos.get(r.seriesId) ?? []), r]);
  return [...grupos.values()];
}

type PropsDoResultado = { r: EventSearchResult; abertoNoInicio: boolean; podeEditar: boolean; onAbrir: (seriesId: string) => void; onMudou: () => void };

function Resultado({ r, abertoNoInicio, podeEditar, onAbrir, onMudou }: PropsDoResultado) {
  const [aberto, setAberto] = useState(abertoNoInicio);
  const aindaVai = r.startDate > hojeIso();

  return (
    <article className="evt-bloco evt-resultado" aria-label={`${r.title}, ${dataBr(r.startDate)}`}>
      <header>
        <p className="evt-ficha-origem">{ORIGEM[r.origin]}{r.coligados.length > 0 ? " · coligação" : ""}</p>
        <h3>{[r.title, ...r.coligados.map((c) => c.title)].join(" + ")}</h3>
        {r.title !== r.seriesName && <p className="evt-base">Evento: {r.seriesName}</p>}
        <p className="evt-resultado-quando">
          <strong>{quando(r.startDate, r.endDate)}</strong> · {r.totalDias} {r.totalDias === 1 ? "dia" : "dias"}
          {r.announcedAudience ? ` · público anunciado ${r.announcedAudience.toLocaleString("pt-BR")}` : ""}
        </p>
        {r.notes && <p className="evt-ficha-notas">{r.notes}</p>}
      </header>

      {r.diasComMovimento === 0 ? (
        <p className="evt-sem">{aindaVai ? "Ainda não aconteceu." : "Sem faturamento registrado nesses dias."}</p>
      ) : (
        <>
          <div className="evt-turnos">
            <Turno nome="Almoço" t={r.almoco} dias={r.totalDias} />
            <Turno nome="Jantar" t={r.jantar} dias={r.totalDias} />
          </div>
          {r.diasComMovimento < r.totalDias && <p className="evt-aviso">Só {r.diasComMovimento} de {r.totalDias} dias têm faturamento registrado.</p>}
        </>
      )}

      <Coligacao r={r} podeEditar={podeEditar} onAbrir={onAbrir} onMudou={onMudou} />

      <div className="evt-resultado-acoes">
        <Button variant="secondary" size="sm" aria-expanded={aberto} leadingIcon={aberto ? <ChevronUp size={15} /> : <ChevronDown size={15} />} onClick={() => setAberto((v) => !v)}>
          {aberto ? "Esconder dia a dia" : "Ver dia a dia"}
        </Button>
        <Button variant="secondary" size="sm" onClick={() => onAbrir(r.seriesId)}>Todas as edições</Button>
      </div>

      {aberto && <TabelaDias dias={r.days} onAbrir={onAbrir} />}
    </article>
  );
}

function Turno({ nome, t, dias }: { nome: string; t: EventShiftTotal; dias: number }) {
  return (
    <section className="evt-turno" aria-label={nome}>
      <h4 className="evt-secao">{nome}</h4>
      <p className="evt-grande">{t.pessoas ?? "—"} <small>{t.pessoas === 1 ? "pessoa" : "pessoas"}{dias > 1 && t.mediaPorDia !== null ? ` · ${t.mediaPorDia} por dia` : ""}</small></p>
      <p className="evt-base">{reais(t.valor)} · ticket {t.ticket === null ? "—" : centavos(t.ticket)}</p>
      {t.parcial && <p className="evt-aviso">Pessoas e valor não cobrem os mesmos dias; veja o dia a dia.</p>}
    </section>
  );
}
