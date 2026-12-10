import { useEffect, useState } from "react";
import {
  type VinculoFuncionario,
  ApiError, createVinculo, deleteVinculo, devolverRescisaoDoVinculo, getVinculos, releaseVinculoRescisao,
} from "../../api/client";
import { useSession } from "../../context/SessionContext";
import {
  Alert, Button, FormField, FormGrid, Money, PanelEyebrow, Select, StatusBadge, Textarea, TextField,
} from "../../design-system";
import { hasPermission } from "../../lib/permissions";
import { maskMoney } from "../../utils/format";
import { ConfirmDialog } from "../ui/ConfirmDialog";
import { dataBr, numeroDeRegistro, valorDoCampo } from "./vinculosFormato";

const VINCULO_VAZIO = { companyId: "", matricula: "", admissao: "", saida: "", motivo: "" };
const RESCISAO_VAZIA = { bruto: "", desconto: "", rotulo: "", gorjeta: "", vencimento: "", notas: "" };

const pedeConfirmacao = (e: unknown) => e instanceof ApiError && e.body?.code === "CONFIRMAR";
const mensagem = (e: unknown) => (e instanceof Error ? e.message : "Não foi possível concluir.");

export function VinculosDialog({ employeeId, nome, onClose }: { employeeId: string; nome: string; onClose: () => void }) {
  const { user } = useSession();
  const podeLancar = hasPermission(user, "payroll", "create");
  const podeExcluir = hasPermission(user, "payroll", "delete");
  const [vinculos, setVinculos] = useState<VinculoFuncionario[] | null>(null);
  const [empresas, setEmpresas] = useState<Array<{ id: string; tradeName: string }>>([]);
  const [novo, setNovo] = useState<typeof VINCULO_VAZIO | null>(null);
  const [rescindindo, setRescindindo] = useState<VinculoFuncionario | null>(null);
  const [rescisao, setRescisao] = useState(RESCISAO_VAZIA);
  const [excluindo, setExcluindo] = useState<VinculoFuncionario | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [aviso, setAviso] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const [confirmando, setConfirmando] = useState<{ texto: string; seguir: () => void } | null>(null);

  async function carregar() {
    const r = await getVinculos(employeeId);
    setVinculos(r.vinculos);
    setEmpresas(r.empresas);
  }
  useEffect(() => {
    carregar().catch((e) => setErro(mensagem(e)));
  }, [employeeId]);

  async function executar(acao: () => Promise<string>) {
    setOcupado(true);
    setErro(null);
    setAviso(null);
    try {
      const feito = await acao();
      await carregar();
      setAviso(feito);
    } catch (e) {
      setErro(mensagem(e));
    } finally {
      setOcupado(false);
    }
  }

  // O servidor pede confirmação (409) antes de mover título ou lançar um segundo acerto no mês.
  async function comConfirmacao<T>(enviar: (confirmado: boolean) => Promise<T>, confirmado: boolean, repetir: () => void): Promise<T | null> {
    try {
      return await enviar(confirmado);
    } catch (e) {
      if (confirmado || !pedeConfirmacao(e)) throw e;
      setConfirmando({ texto: mensagem(e), seguir: repetir });
      return null;
    }
  }

  const salvarVinculo = (confirmado = false): Promise<void> => executar(async () => {
    const criado = await comConfirmacao((ok) => createVinculo(employeeId, { ...novo!, confirmaMoverRescisao: ok }), confirmado, () => salvarVinculo(true));
    if (!criado) return "";
    setNovo(null);
    return `Vínculo registrado com o número ${numeroDeRegistro(criado.numero)}.${criado.rescisaoAdotada ? " A rescisão que já estava lançada passou para ele." : ""}`;
  });

  const lancarRescisao = (confirmado = false): Promise<void> => executar(async () => {
    const lancada = await comConfirmacao((ok) => releaseVinculoRescisao(rescindindo!.id, {
      confirmaOutraRescisao: ok,
      grossAmount: valorDoCampo(rescisao.bruto), otherDiscount: valorDoCampo(rescisao.desconto),
      otherDiscountLabel: rescisao.rotulo, gorjeta: valorDoCampo(rescisao.gorjeta), dueDate: rescisao.vencimento, notes: rescisao.notas,
    }), confirmado, () => lancarRescisao(true));
    if (!lancada) return "";
    setRescindindo(null);
    return "Rescisão lançada em Contas a Pagar.";
  });

  const devolver = (v: VinculoFuncionario) => executar(async () => {
    await devolverRescisaoDoVinculo(v.id);
    return "Rescisão devolvida ao cadastro atual.";
  });

  const confirmarExclusao = () => {
    const alvo = excluindo!;
    setExcluindo(null);
    return executar(async () => {
      await deleteVinculo(alvo.id);
      return `Vínculo ${numeroDeRegistro(alvo.numero)} excluído.`;
    });
  };

  const liquido = Math.round((valorDoCampo(rescisao.bruto) - valorDoCampo(rescisao.desconto)) * 100) / 100;

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="vinculos-titulo">
      <section className="panel modal-panel">
        <div className="section-heading">
          <div>
            <PanelEyebrow>Vínculos</PanelEyebrow>
            <h2 id="vinculos-titulo">{nome}</h2>
          </div>
          <Button variant="secondary" onClick={onClose}>Fechar</Button>
        </div>

        {erro && <div style={{ marginBottom: 12 }}><Alert tone="error">{erro}</Alert></div>}
        {aviso && <div style={{ marginBottom: 12 }}><Alert tone="success">{aviso}</Alert></div>}

        {vinculos === null && !erro && <p>Carregando…</p>}
        {vinculos?.map((v) => (
          <article key={v.id} style={{ borderTop: "1px solid var(--color-border, #e5e0d8)", padding: "12px 0" }}>
            <div style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center", justifyContent: "space-between" }}>
              <strong>Registro {numeroDeRegistro(v.numero)}</strong>
              <StatusBadge tone={v.saida ? "neutral" : "success"}>{v.atual ? (v.saida ? "Cadastro atual · desligado" : "Atual") : "Anterior"}</StatusBadge>
            </div>
            <div>{v.empresa ?? "Sem empresa no cadastro"}{v.matricula ? ` · matrícula ${v.matricula}` : ""}</div>
            <div>{dataBr(v.admissao)} até {v.saida ? dataBr(v.saida) : "hoje"}{v.motivo ? ` · ${v.motivo}` : ""}</div>
            {v.rescisao && (
              <div>
                Rescisão <Money value={v.rescisao.valor} /> · {v.rescisao.paga ? "paga" : "a pagar"} · vencimento {dataBr(v.rescisao.vencimento)}
              </div>
            )}
            {!v.atual && (
              <div style={{ display: "flex", flexWrap: "wrap", gap: 8, marginTop: 8 }}>
                {!v.rescisao && podeLancar && (
                  <Button variant="secondary" onClick={() => { setRescindindo(v); setNovo(null); setRescisao(RESCISAO_VAZIA); }}>Lançar rescisão</Button>
                )}
                {!v.rescisao && podeExcluir && <Button variant="secondary" onClick={() => setExcluindo(v)}>Excluir vínculo</Button>}
                {v.rescisao?.movida && podeLancar && <Button variant="secondary" disabled={ocupado} onClick={() => devolver(v)}>Devolver rescisão ao cadastro</Button>}
              </div>
            )}
          </article>
        ))}

        {rescindindo && (
          <>
            <h3>Rescisão do registro {numeroDeRegistro(rescindindo.numero)}</h3>
            <p>Valores do termo da contabilidade. A competência é o mês da saída ({dataBr(rescindindo.saida)}). O cadastro atual não muda.</p>
            <FormGrid cols={2}>
              <FormField label="Total bruto do termo" required>
                <TextField value={rescisao.bruto} onChange={(e) => setRescisao({ ...rescisao, bruto: maskMoney(e.target.value) })} placeholder="0,00" inputMode="numeric" />
              </FormField>
              <FormField label="Total de deduções">
                <TextField value={rescisao.desconto} onChange={(e) => setRescisao({ ...rescisao, desconto: maskMoney(e.target.value) })} placeholder="0,00" inputMode="numeric" />
              </FormField>
              <FormField label="O que foi deduzido">
                <TextField value={rescisao.rotulo} onChange={(e) => setRescisao({ ...rescisao, rotulo: e.target.value })} placeholder="INSS, adiantamento…" />
              </FormField>
              <FormField label="Vencimento" required>
                <TextField type="date" value={rescisao.vencimento} onChange={(e) => setRescisao({ ...rescisao, vencimento: e.target.value })} />
              </FormField>
              <FormField label="Gorjeta incluída no bruto">
                <TextField value={rescisao.gorjeta} onChange={(e) => setRescisao({ ...rescisao, gorjeta: maskMoney(e.target.value) })} placeholder="0,00" inputMode="numeric" />
              </FormField>
              <div className="ds-form-grid-span-all">
                <FormField label="Observações">
                  <Textarea rows={2} value={rescisao.notas} onChange={(e) => setRescisao({ ...rescisao, notas: e.target.value })} />
                </FormField>
              </div>
            </FormGrid>
            <p>Líquido a pagar: <strong><Money value={liquido} /></strong></p>
            <div className="form-actions">
              <Button variant="secondary" onClick={() => setRescindindo(null)}>Cancelar</Button>
              <Button onClick={() => lancarRescisao()} disabled={ocupado || liquido <= 0 || !rescisao.vencimento}>{ocupado ? "Lançando..." : "Liberar para Contas a Pagar"}</Button>
            </div>
          </>
        )}

        {novo && (
          <>
            <h3>Registrar vínculo anterior</h3>
            <FormGrid cols={2}>
              <FormField label="Empresa" required>
                <Select value={novo.companyId} onChange={(e) => setNovo({ ...novo, companyId: e.target.value })} placeholder="Selecione a empresa"
                  options={empresas.map((c) => ({ value: c.id, label: c.tradeName }))} />
              </FormField>
              <FormField label="Matrícula no extrato">
                <TextField value={novo.matricula} onChange={(e) => setNovo({ ...novo, matricula: e.target.value })} />
              </FormField>
              <FormField label="Admissão" required>
                <TextField type="date" value={novo.admissao} onChange={(e) => setNovo({ ...novo, admissao: e.target.value })} />
              </FormField>
              <FormField label="Saída" required>
                <TextField type="date" value={novo.saida} onChange={(e) => setNovo({ ...novo, saida: e.target.value })} />
              </FormField>
              <div className="ds-form-grid-span-all">
                <FormField label="Motivo da saída">
                  <TextField value={novo.motivo} onChange={(e) => setNovo({ ...novo, motivo: e.target.value })} />
                </FormField>
              </div>
            </FormGrid>
            <div className="form-actions">
              <Button variant="secondary" onClick={() => setNovo(null)}>Cancelar</Button>
              <Button onClick={() => salvarVinculo()} disabled={ocupado || !novo.companyId || !novo.admissao || !novo.saida}>{ocupado ? "Salvando..." : "Registrar vínculo"}</Button>
            </div>
          </>
        )}

        {!novo && !rescindindo && podeLancar && vinculos && (
          <div className="form-actions">
            <Button onClick={() => { setNovo(VINCULO_VAZIO); setAviso(null); }}>Registrar vínculo anterior</Button>
          </div>
        )}
      </section>

      <ConfirmDialog
        open={confirmando !== null}
        title="Confirmar"
        description={confirmando?.texto ?? ""}
        confirmLabel="Confirmar"
        onConfirm={() => { const seguir = confirmando!.seguir; setConfirmando(null); seguir(); }}
        onCancel={() => setConfirmando(null)}
      />
      <ConfirmDialog
        open={excluindo !== null}
        title="Excluir este vínculo?"
        description={excluindo ? `Registro ${numeroDeRegistro(excluindo.numero)}, ${dataBr(excluindo.admissao)} até ${dataBr(excluindo.saida)}. O número não é reaproveitado.` : ""}
        confirmLabel="Excluir vínculo"
        tone="danger"
        onConfirm={confirmarExclusao}
        onCancel={() => setExcluindo(null)}
      />
    </div>
  );
}
