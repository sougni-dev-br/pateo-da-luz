import { Printer } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";

import { pdv, type CupomDoDia, type CuponsDoDia as Dados } from "../../api/pdv";
import { Alert, Button, EmptyState, TextField } from "../../design-system";
import { reais } from "../../lib/dinheiro";
import { useImpressaoDoDanfe } from "./ImpressaoDanfe";
import { hojeEmSaoPaulo } from "./ResumosEnviados";
import { useAcao } from "./useAcao";

export const ESTADO_DO_CUPOM: Record<CupomDoDia["estado"], string> = {
  AUTORIZADA: "Autorizada",
  ENVIADA: "Aguardando a SEFAZ",
  CONTINGENCIA_PENDENTE: "Em contingência",
  REJEITADA: "Recusada",
  DENEGADA: "Denegada",
  CANCELADA: "Cancelada",
};

const hora = (iso: string) => new Date(iso).toLocaleTimeString("pt-BR", { timeZone: "America/Sao_Paulo", hour: "2-digit", minute: "2-digit" });

/** "Mesa 12 · pessoa 2" ou "Balcão (comanda 7)". */
export function ondeFoi(c: Pick<CupomDoDia, "mesa" | "comanda" | "parte">): string {
  const local = c.mesa !== null ? `Mesa ${c.mesa}` : `Balcão (comanda ${c.comanda})`;
  return c.parte !== null ? `${local} · pessoa ${c.parte}` : local;
}

/**
 * Caixa › Cupons: as NFC-e do dia, com os totais e a reimpressão do cupom autorizado.
 * Abre no dia operacional do turno aberto: depois da meia-noite o turno ainda é do dia anterior.
 */
export function CuponsDoDia({ diaDoTurno }: { diaDoTurno?: string | null }) {
  const [dia, setDia] = useState(() => diaDoTurno ?? hojeEmSaoPaulo());
  const [dados, setDados] = useState<Dados | null>(null);
  const { erro, ocupado, rodar } = useAcao();
  const { imprimir, portal } = useImpressaoDoDanfe();
  const diaValido = /^\d{4}-\d{2}-\d{2}$/.test(dia);

  // Digitar o ano dispara uma consulta por tecla: só a resposta do dia que está no campo pode ocupar a tela.
  const diaAtual = useRef(dia);
  diaAtual.current = dia;
  const carregar = useCallback(() => {
    if (!diaValido) return;
    void rodar(async () => {
      const resposta = await pdv.cuponsDoDia(dia);
      if (diaAtual.current === dia) setDados(resposta);
    });
  }, [dia, diaValido, rodar]);
  useEffect(() => { setDados(null); carregar(); }, [carregar]);

  async function reimprimir(id: string) {
    const danfe = await rodar(() => pdv.danfeDoCupom(id));
    if (danfe) imprimir(danfe);
  }

  const t = dados?.totais;
  const homologacao = dados?.cupons.some((c) => c.homologacao);
  return (
    <div className="pdv-cupons">
      <div className="pdv-filtros">
        <TextField label="Dia" type="date" value={dia} max={hojeEmSaoPaulo()} onChange={(e) => setDia(e.target.value)} />
        <Button variant="secondary" disabled={ocupado || !diaValido} onClick={carregar}>Atualizar</Button>
      </div>
      {erro && <Alert tone="error">{erro}</Alert>}
      {!diaValido && <Alert tone="info">Escolha o dia.</Alert>}
      {t && (
        <p className="pdv-cupons-totais" role="status">
          <strong>{t.autorizadas === 1 ? "1 cupom autorizado" : `${t.autorizadas} cupons autorizados`} · {reais(t.valorAutorizado)}</strong>
          {t.pendentes > 0 && <span className="pdv-cupons-alerta">{t.pendentes} aguardando a SEFAZ</span>}
          {t.recusadas > 0 && <span className="pdv-cupons-alerta">{t.recusadas === 1 ? "1 recusado" : `${t.recusadas} recusados`}</span>}
          {t.canceladas > 0 && <span>{t.canceladas === 1 ? "1 cancelado" : `${t.canceladas} cancelados`}</span>}
        </p>
      )}
      {homologacao && <Alert tone="info">Há cupons em homologação: são de teste, não têm valor fiscal e entram nos totais acima.</Alert>}
      {dados?.limiteAtingido && <Alert tone="warning">O dia passou de 2.000 notas: a lista e os totais mostram só as 2.000 emitidas por último.</Alert>}
      {dados && dados.cupons.length === 0 && <EmptyState title="Nenhum cupom neste dia" description="As NFC-e aparecem aqui quando as contas são fechadas com a emissão ligada." />}
      {dados && dados.cupons.length > 0 && (
        <div className="pdv-tabela-rolagem">
          <table className="pdv-tabela-trilha pdv-tabela-cupons">
            <caption className="sr-only">Cupons fiscais (NFC-e) de {dia.split("-").reverse().join("/")}</caption>
            <thead>
              <tr><th scope="col">Nº</th><th scope="col">Hora</th><th scope="col">Onde</th><th scope="col">Consumidor</th><th scope="col">Valor</th><th scope="col">Situação</th><th scope="col"><span className="sr-only">Ações</span></th></tr>
            </thead>
            <tbody>
              {dados.cupons.map((c) => (
                <tr key={c.id} className={c.estado === "AUTORIZADA" ? undefined : "pdv-cupom-problema"}>
                  <td>{c.numero}<small> · série {c.serie}</small></td>
                  <td><time dateTime={c.emitidaEm}>{hora(c.emitidaEm)}</time><small> · {c.turno}º turno</small></td>
                  <td>{ondeFoi(c)}</td>
                  <td>{c.consumidor ? `${c.consumidor.tipo} final ${c.consumidor.final}` : <span className="pdv-muted">—</span>}</td>
                  <td>{reais(c.valor)}</td>
                  <td>{ESTADO_DO_CUPOM[c.estado]}{c.motivo && <small> · {c.motivo}</small>}</td>
                  <td>
                    {c.estado === "AUTORIZADA" && (
                      <Button size="sm" variant="secondary" leadingIcon={<Printer size={14} aria-hidden />} disabled={ocupado}
                        aria-label={`Reimprimir o cupom ${c.numero}`} onClick={() => void reimprimir(c.id)}>Reimprimir</Button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {portal}
    </div>
  );
}
