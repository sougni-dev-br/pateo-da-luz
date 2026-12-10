import { Delete, ShieldCheck } from "lucide-react";
import { useEffect, useRef, useState, type KeyboardEvent } from "react";

import { pdv, type Autorizacao, type MotivoPadrao, type Supervisor } from "../../api/pdv";
import { Dialog } from "../../components/ui/Dialog";
import { Alert, Button } from "../../design-system";
import { EscolhaDeMotivo, motivoCompleto, SEM_MOTIVO } from "./EscolhaDeMotivo";

export type PedidoDeAutorizacao = {
  titulo: string;
  /** O que vai acontecer, em uma linha, para o supervisor saber o que autoriza. */
  resumo: string;
  /** Mostra um campo de motivo (obrigatório, 3+ letras) antes do PIN. */
  pedeMotivo?: boolean;
  /** Tamanho do motivo, quando a regra é outra (a justificativa da NFC-e vai de 15 a 255). Padrão: 3 a 200. */
  motivoMinimo?: number;
  motivoMaximo?: number;
  /** Rótulo e exemplo do campo de motivo. */
  rotuloDoMotivo?: string;
  exemploDoMotivo?: string;
  /** Chamado com o PIN digitado; devolve a mensagem de erro (PIN errado, bloqueio) ou null se deu certo. */
  /** Motivos cadastrados para a ação: aparecem para escolher, e o texto vira complemento. */
  motivos?: MotivoPadrao[];
  executar: (autorizacao: Autorizacao, motivo: string, motivoId?: string) => Promise<string | null>;
};

/** `oculto`: no aparelho, enquanto pede a identificação de novo; o diálogo sai da frente guardando o motivo, nunca a senha. */
type Props = { pedido: PedidoDeAutorizacao | null; aoFechar: () => void; oculto?: boolean };

const TECLAS = ["1", "2", "3", "4", "5", "6", "7", "8", "9"];
const TAMANHO = 6;

/** O PIN fica só neste diálogo, em memória, e é apagado ao fechar ou ao errar. Nunca vai para storage nem para log. */
export function PinDeSupervisor({ pedido, aoFechar, oculto = false }: Props) {
  const [supervisores, setSupervisores] = useState<Supervisor[] | null>(null);
  const [supervisorId, setSupervisorId] = useState("");
  const [pin, setPin] = useState("");
  const [motivo, setMotivo] = useState("");
  const [motivoId, setMotivoId] = useState("");
  const [erro, setErro] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);
  const aberto = pedido !== null;
  const visorRef = useRef<HTMLDivElement>(null);
  // Sem outra pessoa que autorize (quem opera nunca aparece na lista), não há PIN a digitar.
  const temQuemAutorize = Boolean(supervisores && supervisores.length > 0);
  const focarVisor = Boolean(supervisores?.length === 1 && !pedido?.pedeMotivo);
  const minimo = pedido?.motivoMinimo ?? 3;
  const padroes = pedido?.pedeMotivo ? pedido.motivos ?? [] : [];
  const motivoCurto = pedido?.pedeMotivo === true
    && (padroes.length > 0 ? !motivoCompleto(padroes, { motivoId, complemento: motivo }) : motivo.trim().length < minimo);

  // A lista chega depois de abrir; sem isto o foco fica no "Fechar" do diálogo, os dígitos se perdem e o Enter fecha.
  // (O React ignora autoFocus em <div>.)
  useEffect(() => {
    if (aberto && focarVisor) visorRef.current?.focus();
  }, [aberto, focarVisor]);

  useEffect(() => {
    if (!aberto) {
      setPin("");
      setMotivo("");
      setMotivoId("");
      setErro(null);
      setSupervisores(null);
      return;
    }
    // Quem se identificar em seguida pode ser outra pessoa: a senha digitada não fica esperando.
    if (oculto) {
      setPin("");
      return;
    }
    // Também ao voltar da identificação: a lista pode ter falhado por ela ter vencido.
    let ativo = true;
    setErro(null);
    pdv.supervisores()
      .then((lista) => {
        if (!ativo) return;
        setSupervisores(lista);
        setSupervisorId((atual) => (lista.some((s) => s.id === atual) ? atual : lista.length === 1 ? lista[0].id : ""));
      })
      .catch((e: Error) => ativo && setErro(e.message));
    return () => { ativo = false; };
  }, [aberto, oculto]);

  const digitar = (tecla: string) => setPin((atual) => (atual.length < TAMANHO ? atual + tecla : atual));
  const apagar = () => setPin((atual) => atual.slice(0, -1));

  async function confirmar() {
    if (!pedido || pin.length !== TAMANHO || !supervisorId || enviando) return;
    if (motivoCurto) return setErro(padroes.length > 0 ? "Escolha o motivo." : `Informe o motivo (pelo menos ${minimo} letras).`);
    setEnviando(true);
    setErro(null);
    const escolhido: [string, string?] = padroes.length > 0 ? [motivo.trim(), motivoId] : [motivo.trim()];
    const mensagem = await pedido.executar({ supervisorId, pin }, ...escolhido);
    setEnviando(false);
    setPin("");
    if (mensagem) setErro(mensagem);
    else aoFechar();
  }

  const aoTeclar = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement) return;
    if (/^\d$/.test(e.key)) { e.preventDefault(); digitar(e.key); }
    else if (e.key === "Backspace") { e.preventDefault(); apagar(); }
    else if (e.key === "Enter") { e.preventDefault(); void confirmar(); }
  };

  return (
    <Dialog open={aberto && !oculto} onOpenChange={(abrir) => !abrir && !enviando && aoFechar()} title={pedido?.titulo ?? "Autorização"} description={pedido?.resumo} size="sm">
      <div className="pdv-pin" onKeyDown={aoTeclar}>
        {supervisores === null && !erro && <p className="pdv-muted">Carregando supervisores…</p>}
        {supervisores?.length === 0 && (
          <Alert tone="warning">
            Nenhum outro supervisor disponível. Quem está operando não autoriza a própria ação: chame outra pessoa com a
            permissão “PDV: supervisão” e senha do PDV cadastrada (a senha se cadastra em PDV › Turno do caixa).
          </Alert>
        )}
        {temQuemAutorize && supervisores && (
          <label className="pdv-campo">
            <span>Supervisor</span>
            <select value={supervisorId} onChange={(e) => setSupervisorId(e.target.value)} autoFocus={supervisores.length > 1}>
              <option value="" disabled>Escolha quem autoriza</option>
              {supervisores.map((s) => <option key={s.id} value={s.id}>{s.nome}</option>)}
            </select>
          </label>
        )}
        {temQuemAutorize && (<>
        {padroes.length > 0 && (
          <EscolhaDeMotivo motivos={padroes} nome="pdv-pin-motivo" escolhido={{ motivoId, complemento: motivo }}
            aoMudar={(e) => { setMotivoId(e.motivoId); setMotivo(e.complemento); }} />
        )}
        {pedido?.pedeMotivo && padroes.length === 0 && (
          <label className="pdv-campo">
            <span>{pedido.rotuloDoMotivo ?? "Motivo"}</span>
            <input value={motivo} maxLength={pedido.motivoMaximo ?? 200} onChange={(e) => setMotivo(e.target.value)} placeholder={pedido.exemploDoMotivo ?? "Ex.: cliente desistiu"} autoFocus
              aria-describedby="pdv-motivo-minimo" onKeyDown={(e) => { if (e.key === "Enter") e.preventDefault(); }} />
            {/* Sem o aviso, o Autorizar desligado não diz o que falta. */}
            {motivoCurto && (
              <small id="pdv-motivo-minimo" className="pdv-campo-dica" aria-live="polite">
                Pelo menos {minimo} letras: faltam {minimo - motivo.trim().length}.
              </small>
            )}
          </label>
        )}
        <div className="pdv-pin-visor" role="status" aria-label={`${pin.length} de ${TAMANHO} dígitos digitados`} tabIndex={0} ref={visorRef}>
          {Array.from({ length: TAMANHO }, (_v, i) => <span key={i} className={i < pin.length ? "cheio" : ""} />)}
        </div>
        {erro && <Alert tone="error">{erro}</Alert>}
        <div className="pdv-pin-teclado">
          {TECLAS.map((t) => <button key={t} type="button" onClick={() => digitar(t)} disabled={enviando}>{t}</button>)}
          <button type="button" className="pdv-pin-apagar" onClick={apagar} disabled={enviando} aria-label="Apagar dígito"><Delete size={18} aria-hidden /></button>
          <button type="button" onClick={() => digitar("0")} disabled={enviando}>0</button>
          <span aria-hidden />
        </div>
        </>)}
        {erro && !temQuemAutorize && <Alert tone="error">{erro}</Alert>}
        <div className="pdv-acoes">
          <Button variant="secondary" onClick={aoFechar} disabled={enviando}>Cancelar</Button>
          {temQuemAutorize && <Button onClick={() => void confirmar()} disabled={pin.length !== TAMANHO || !supervisorId || enviando || motivoCurto} leadingIcon={<ShieldCheck size={16} aria-hidden />}>
            {enviando ? "Conferindo…" : "Autorizar"}
          </Button>}
        </div>
      </div>
    </Dialog>
  );
}
