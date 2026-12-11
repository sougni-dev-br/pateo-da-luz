import { Ban, CopyPlus, FileCode2, FileWarning, Printer, RotateCw } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";

import { novoClientId, pdv, type CupomDoDia, type CuponsDoDia as Dados, type PendenciasFiscais as Pendencias } from "../../api/pdv";
import { Alert, Button, EmptyState, TextField } from "../../design-system";
import { reais } from "../../lib/dinheiro";
import { useImpressaoDoDanfe } from "./ImpressaoDanfe";
import { PagamentosFechados } from "./PagamentosFechados";
import { PendenciasFiscais } from "./PendenciasFiscais";
import { PinDeSupervisor, type PedidoDeAutorizacao } from "./PinDeSupervisor";
import { hojeEmSaoPaulo } from "./ResumosEnviados";
import { mensagemDe, useAcao } from "./useAcao";
import { ondeEsta } from "./ondeEsta";

export const ESTADO_DO_CUPOM: Record<CupomDoDia["estado"], string> = {
  AUTORIZADA: "Autorizada",
  ENVIADA: "Aguardando a SEFAZ",
  CONTINGENCIA_PENDENTE: "Em contingência",
  REJEITADA: "Recusada",
  DENEGADA: "Denegada",
  CANCELADA: "Cancelada",
  SUBSTITUIDA: "Substituída pela contingência",
};

/** Aguardando a SEFAZ ou recusada: o caixa pode mandar de novo. Denegada não: é com o contador. */
const REENVIAVEL: CupomDoDia["estado"][] = ["ENVIADA", "REJEITADA", "CONTINGENCIA_PENDENTE"];
/** Só a nota que a SEFAZ autorizou tem o XML de autorização; o da cancelada (por fora) não existe no PDV. */
const COM_XML: CupomDoDia["estado"][] = ["AUTORIZADA"];

const RESULTADO_DO_REENVIO = {
  AUTORIZADA: "Cupom autorizado pela SEFAZ.",
  PENDENTE: "A SEFAZ ainda não respondeu: o PDV tenta de novo sozinho.",
  REJEITADA: "A SEFAZ recusou de novo: veja o motivo na linha do cupom.",
  DENEGADA: "A SEFAZ denegou o uso desta nota: fale com o contador.",
  CONTINGENCIA: "A SEFAZ continua sem responder: a nota segue em contingência, e o PDV tenta de novo sozinho.",
} as const;

/** Cupom com DANFE: o autorizado e o emitido em contingência (sai com o aviso). */
const IMPRIMIVEL: CupomDoDia["estado"][] = ["AUTORIZADA", "CONTINGENCIA_PENDENTE"];

/** "Transmitir até": o prazo da contingência, com o aviso quando venceu (a SEFAZ pode recusar ou marcar como fora de prazo). */
export function prazoDaContingencia(c: Pick<CupomDoDia, "estado" | "transmitirAte" | "ocorrenciaRegistrada">, agora = Date.now()): string | null {
  if (c.estado !== "CONTINGENCIA_PENDENTE") return null;
  // Recusada: não há mais o que transmitir; quem resolve é o contador.
  if (c.ocorrenciaRegistrada) return "recusada pela SEFAZ · com o contador";
  if (!c.transmitirAte) return null;
  const quando = new Date(c.transmitirAte).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
  return Date.parse(c.transmitirAte) < agora ? `prazo de transmissão vencido em ${quando}: avise o contador` : `transmitir até ${quando}`;
}

/** Dentro dos 30 minutos o PDV cancela; depois, só registra a ocorrência para o contador (D-F2-6). O servidor confere de novo. */
export const cancelavelAgora = (c: Pick<CupomDoDia, "estado" | "cancelavelAte">, agora = Date.now()) =>
  c.estado === "AUTORIZADA" && c.cancelavelAte !== null && Date.parse(c.cancelavelAte) > agora;

function resultadoDoCancelamento(r: { estornados: number; caixaEntregue: boolean; parteReaberta?: number | null }) {
  if (r.parteReaberta === null) return "Cupom cancelado, mas o turno já estava encerrado: a parte não reabriu e ficou registrada para a conferência.";
  if (r.parteReaberta !== undefined) return `Cupom cancelado. A parte da pessoa ${r.parteReaberta} voltou a ficar aberta, com os pagamentos como estavam: corrija e feche de novo.`;
  if (r.caixaEntregue) return "Cupom e conta cancelados. O caixa do pagamento já tinha sido entregue: o estorno não foi feito e ficou registrado para a conferência.";
  if (r.estornados === 0) return "Cupom e conta cancelados.";
  return `Cupom e conta cancelados; ${r.estornados === 1 ? "o pagamento foi estornado" : `${r.estornados} pagamentos foram estornados`}.`;
}

const hora = (iso: string) => new Date(iso).toLocaleTimeString("pt-BR", { timeZone: "America/Sao_Paulo", hour: "2-digit", minute: "2-digit" });

/** "Mesa 12 · pessoa 2", "Comanda 27" ou "Balcão · nº 7". */
export function ondeFoi(c: Pick<CupomDoDia, "mesa" | "comanda" | "cartao" | "parte">): string {
  const local = ondeEsta({ mesa: c.mesa, cartao: c.cartao, numero: c.comanda });
  return c.parte !== null ? `${local} · pessoa ${c.parte}` : local;
}

/**
 * Caixa › Cupons: as NFC-e do dia, com os totais e a reimpressão do cupom autorizado.
 * Abre no dia operacional do turno aberto: depois da meia-noite o turno ainda é do dia anterior.
 * Com o fiscal (aprovar), cancela o cupom em até 30 minutos ou, depois, registra a ocorrência; sempre com supervisor.
 */
export function CuponsDoDia({ diaDoTurno, podeReenviar = false, podeBaixarXml = false, podeCancelar = false, identificando = false, aoAbrirConta }: {
  diaDoTurno?: string | null; podeReenviar?: boolean; podeBaixarXml?: boolean; podeCancelar?: boolean; identificando?: boolean;
  /** Só para quem vende: sem isto o botão "Refazer a conta" não aparece. */
  aoAbrirConta?: (pedidoId: string) => void;
}) {
  const [dia, setDia] = useState(() => diaDoTurno ?? hojeEmSaoPaulo());
  const [dados, setDados] = useState<Dados | null>(null);
  const [pendencias, setPendencias] = useState<Pendencias | null>(null);
  const [erroDasPendencias, setErroDasPendencias] = useState<string | null>(null);
  const [aviso, setAviso] = useState<string | null>(null);
  const [autorizacao, setAutorizacao] = useState<PedidoDeAutorizacao | null>(null);
  // Vence o prazo de um cupom na tela: redesenha, e o "Cancelar" vira "Ocorrência" sem precisar recarregar.
  const [relogio, setRelogio] = useState(0);
  const campoDoDia = useRef<HTMLDivElement>(null);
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
  useEffect(() => { setDados(null); setAviso(null); carregar(); }, [carregar]);
  useEffect(() => {
    const agora = Date.now();
    const faltam = (dados?.cupons ?? []).map((c) => (cancelavelAgora(c, agora) ? Date.parse(c.cancelavelAte!) - agora : Infinity));
    const proximo = Math.min(Infinity, ...faltam);
    if (!Number.isFinite(proximo)) return;
    const espera = setTimeout(() => setRelogio((n) => n + 1), proximo + 250);
    return () => clearTimeout(espera);
  }, [dados, relogio]);

  // Pendências não dependem do dia: lidas ao abrir, no Atualizar e depois de um reenvio. A falha delas não esconde a lista.
  const carregarPendencias = useCallback(async () => {
    try {
      setPendencias(await pdv.pendenciasFiscais());
      setErroDasPendencias(null);
    } catch (e) {
      setErroDasPendencias(mensagemDe(e));
    }
  }, []);
  useEffect(() => { void carregarPendencias(); }, [carregarPendencias]);

  function atualizar() {
    setAviso(null);
    carregar();
    void carregarPendencias();
  }

  // O botão do dia some quando o dia abre: o foco vai para o campo do dia, e não se perde na página.
  function abrirDia(novo: string) {
    setDia(novo);
    campoDoDia.current?.querySelector("input")?.focus();
  }

  async function reimprimir(id: string) {
    const danfe = await rodar(() => pdv.danfeDoCupom(id));
    if (danfe) imprimir(danfe);
  }

  async function reenviar(id: string) {
    setAviso(null);
    const doDia = dia;
    const resultado = await rodar(() => pdv.reenviarCupom(id));
    void carregarPendencias();
    // Trocou de dia durante o reenvio: o resultado não é do dia na tela.
    if (!resultado || diaAtual.current !== doDia) return;
    setAviso(RESULTADO_DO_REENVIO[resultado.situacao]);
    carregar();
  }

  // Um clientId por conta: tocar de novo depois de uma falha de rede não abre duas.
  const chavesDeRefazer = useRef(new Map<string, string>());
  async function refazer(pedidoId: string) {
    setAviso(null);
    const clientId = chavesDeRefazer.current.get(pedidoId) ?? novoClientId();
    chavesDeRefazer.current.set(pedidoId, clientId);
    const nova = await rodar(() => pdv.refazerConta(clientId, pedidoId));
    // Falhou: a lista fica como está, para a mensagem continuar na tela (o "Atualizar" relê).
    if (nova) aoAbrirConta?.(nova.id);
  }

  const baixarXml = (cupom: CupomDoDia) => void rodar(() => pdv.baixarXmlDoCupom(cupom));

  // Um clientId por diálogo: tentar de novo (PIN errado, SEFAZ sem resposta) não cancela duas vezes.
  function pedirCancelamento(c: CupomDoDia) {
    setAviso(null);
    const clientId = novoClientId();
    setAutorizacao({
      titulo: `Cancelar o cupom ${c.numero}`,
      resumo: c.parte !== null
        ? `${ondeFoi(c)} · ${reais(c.valor)}. Só a nota desta pessoa é cancelada na SEFAZ, e a parte volta a ficar aberta, com os pagamentos como estão. Corrija e feche de novo para emitir outra nota.`
        : `${ondeFoi(c)} · ${reais(c.valor)}. A nota é cancelada na SEFAZ, a conta é cancelada e os pagamentos são estornados. Não se desfaz.`,
      pedeMotivo: true, motivoMinimo: 15, motivoMaximo: 255,
      rotuloDoMotivo: "Justificativa (vai para a SEFAZ)", exemploDoMotivo: "Ex.: cliente desistiu da compra",
      executar: async (aut, justificativa) => {
        try {
          const r = await pdv.cancelarCupom(clientId, c.id, justificativa, aut);
          const dica = aoAbrirConta && r.parteReaberta === undefined && !r.caixaEntregue ? " Para vender de novo com a correção, use \"Refazer a conta\" na linha do cupom." : "";
          setAviso(resultadoDoCancelamento(r) + dica);
          carregar();
          return null;
        } catch (e) {
          // O servidor pode ter visto o prazo vencer ou a nota mudar: a lista atualiza por trás do diálogo.
          carregar();
          return mensagemDe(e);
        }
      },
    });
  }

  // Original que a SEFAZ autorizou além da contingência: cancelada por substituição, sempre com supervisor.
  function pedirSubstituicao(s: Pendencias["substituicoes"][number]) {
    setAviso(null);
    setAutorizacao({
      titulo: `Cancelar a nota ${s.numero} por substituição`,
      resumo: `A SEFAZ autorizou a nota ${s.numero} sem a resposta chegar, e a venda também saiu na nota ${s.numeroDaContingencia ?? "de contingência"}, que é a que vale. `
        + "A nota repetida é cancelada na SEFAZ; a conta e os pagamentos não mudam. Não se desfaz.",
      executar: async (aut) => {
        try {
          const r = await pdv.cancelarPorSubstituicao(s.notaId, aut);
          setAviso(`Nota ${s.numero} cancelada por substituição (protocolo ${r.protocolo}). A nota ${r.numeroDaContingencia} segue valendo.`);
          await carregarPendencias();
          carregar();
          return null;
        } catch (e) {
          // A SEFAZ pode ter respondido ou a nota mudado: a lista atualiza por trás do diálogo.
          await carregarPendencias();
          return mensagemDe(e);
        }
      },
    });
  }

  function pedirOcorrencia(c: CupomDoDia) {
    setAviso(null);
    const clientId = novoClientId();
    setAutorizacao({
      titulo: `Ocorrência do cupom ${c.numero}`,
      resumo: c.parte !== null
        ? "Passaram os 30 minutos ou o turno desta conta já foi encerrado: o PDV não cancela mais. Registre o pedido para o contador decidir; nada muda na nota nem na conta."
        : "Passaram os 30 minutos: o PDV não cancela mais. Registre o pedido para o contador decidir; nada muda na nota nem na conta.",
      pedeMotivo: true, motivoMaximo: 500, exemploDoMotivo: "Ex.: cliente pediu o cancelamento no dia seguinte",
      executar: async (aut, motivo) => {
        try {
          await pdv.ocorrenciaDoCupom(clientId, c.id, motivo, aut);
          setAviso("Ocorrência registrada para o contador. A nota continua autorizada.");
          return null;
        } catch (e) {
          // A recusa pode ter mudado a nota (a SEFAZ já tinha o cancelamento e o PDV o concluiu): a lista atualiza.
          carregar();
          return mensagemDe(e);
        }
      },
    });
  }

  const t = dados?.totais;
  const homologacao = dados?.cupons.some((c) => c.homologacao);
  return (
    <div className="pdv-cupons">
      <div className="pdv-filtros">
        <div ref={campoDoDia}>
          <TextField label="Dia" type="date" value={dia} max={hojeEmSaoPaulo()} onChange={(e) => setDia(e.target.value)} />
        </div>
        <Button variant="secondary" disabled={ocupado || !diaValido} onClick={atualizar}>Atualizar</Button>
      </div>
      {/* Antes da lista: no fim de um dia cheio ninguém acharia. Vale para as contas do turno aberto, não para o dia escolhido. */}
      {podeReenviar && <PagamentosFechados identificando={identificando} />}
      {erro && <Alert tone="error">{erro}</Alert>}
      {aviso && <Alert tone="info">{aviso}</Alert>}
      {erroDasPendencias && <Alert tone="warning">Não foi possível ler as pendências fiscais: {erroDasPendencias}</Alert>}
      {pendencias && diaValido && <PendenciasFiscais dados={pendencias} diaAberto={dia} aoAbrirDia={abrirDia} aoCancelarSubstituicao={podeCancelar ? pedirSubstituicao : undefined} ocupado={ocupado} />}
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
                  <td>
                    {ESTADO_DO_CUPOM[c.estado]}{c.motivo && <small> · {c.motivo}</small>}
                    {c.refeitaEm && <small> · refeita: {ondeEsta({ mesa: c.refeitaEm.mesa, cartao: c.refeitaEm.cartao, numero: c.refeitaEm.comanda })}</small>}
                    {c.ocorrenciaRegistrada && c.estado === "AUTORIZADA" && <small className="pdv-cupom-ocorrencia"> · ocorrência registrada para o contador</small>}
                    {prazoDaContingencia(c) && <small className="pdv-cupom-ocorrencia"> · {prazoDaContingencia(c)}</small>}
                  </td>
                  <td className="pdv-cupom-acoes">
                    {IMPRIMIVEL.includes(c.estado) && (
                      <Button size="sm" variant="secondary" leadingIcon={<Printer size={14} aria-hidden />} disabled={ocupado}
                        aria-label={`Reimprimir o cupom ${c.numero}`} onClick={() => void reimprimir(c.id)}>Reimprimir</Button>
                    )}
                    {podeReenviar && REENVIAVEL.includes(c.estado) && !(c.estado === "CONTINGENCIA_PENDENTE" && c.ocorrenciaRegistrada) && (
                      <Button size="sm" variant="secondary" leadingIcon={<RotateCw size={14} aria-hidden />} disabled={ocupado}
                        aria-label={`${c.estado === "CONTINGENCIA_PENDENTE" ? "Transmitir" : "Reenviar"} o cupom ${c.numero} à SEFAZ`} onClick={() => void reenviar(c.id)}>
                        {c.estado === "CONTINGENCIA_PENDENTE" ? "Transmitir" : "Reenviar"}
                      </Button>
                    )}
                    {podeBaixarXml && COM_XML.includes(c.estado) && (
                      <Button size="sm" variant="secondary" leadingIcon={<FileCode2 size={14} aria-hidden />} disabled={ocupado}
                        aria-label={`Baixar o XML do cupom ${c.numero}`} onClick={() => baixarXml(c)}>XML</Button>
                    )}
                    {aoAbrirConta && c.podeRefazer && c.pedidoId && (
                      <Button size="sm" variant="secondary" leadingIcon={<CopyPlus size={14} aria-hidden />} disabled={ocupado}
                        aria-label={`Refazer a conta do cupom ${c.numero}`} onClick={() => void refazer(c.pedidoId!)}>Refazer a conta</Button>
                    )}
                    {podeCancelar && c.estado === "AUTORIZADA" && (cancelavelAgora(c) ? (
                      <Button size="sm" variant="secondary" leadingIcon={<Ban size={14} aria-hidden />} disabled={ocupado}
                        aria-label={`Cancelar o cupom ${c.numero}`} onClick={() => pedirCancelamento(c)}>Cancelar</Button>
                    ) : !c.ocorrenciaRegistrada && (
                      <Button size="sm" variant="secondary" leadingIcon={<FileWarning size={14} aria-hidden />} disabled={ocupado}
                        aria-label={`Registrar ocorrência do cupom ${c.numero}`} onClick={() => pedirOcorrencia(c)}>Ocorrência</Button>
                    ))}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {portal}
      <PinDeSupervisor pedido={autorizacao} aoFechar={() => setAutorizacao(null)} oculto={identificando} />
    </div>
  );
}
