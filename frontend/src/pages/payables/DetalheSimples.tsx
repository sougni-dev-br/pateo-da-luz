import { Trash2 } from "lucide-react";
import type { AuditLog, Payable, SalarioComposicao } from "../../api/client";
import { Notice, type NoticeState } from "../../components/Notice";
import { Button, Money } from "../../design-system";
import { formatDate } from "../../utils/format";
import { Campo, StatusTitulo } from "./Campos";
import { Janela } from "./Janela";
import { MembrosDoLote } from "./MembrosDoLote";
import { estaEmAberto, isExtra, isFolhaLote, isPayroll } from "./regras";
import { TabelaAuditoria } from "./TabelaAuditoria";

type Props = {
  titulo: Payable;
  historico: AuditLog[];
  notice: NoticeState | null;
  /** null = formulário de exclusão fechado. */
  excluirMotivo: string | null;
  excluindo: boolean;
  /** Só quem pode gerir Contas a Pagar vê "Excluir lançamento". */
  podeGerir: boolean;
  onMotivo: (motivo: string | null) => void;
  onExcluir: () => void;
  onFechar: () => void;
};

const MIN_MOTIVO = 3;

/** Salário de quem tem salário combinado: de onde vem o valor integral (só chega a quem vê salários). */
function ComposicaoSalario({ c }: { c: SalarioComposicao }) {
  if (c.tipo === "DECIMO_SOMADO") {
    return (
      <section className="modal-section">
        <h3 className="modal-section-title">13º salário: de onde vem o valor</h3>
        <p className="pg-texto">
          Líquido do extrato da contabilidade <Money value={c.liquidoExtrato} /> + {c.descricao ?? "valor somado"} <Money value={c.complemento} /> = <strong><Money value={c.total} /></strong>
        </p>
        <p className="pg-nota">Um título só: pague o valor inteiro deste título.</p>
      </section>
    );
  }
  if (c.tipo === "FERIAS_SOMADO") {
    return (
      <section className="modal-section">
        <h3 className="modal-section-title">Férias: de onde vem o valor</h3>
        <p className="pg-texto">
          Líquido do recibo da contabilidade <Money value={c.liquidoExtrato} /> + {c.descricao ?? "valor somado"} <Money value={c.complemento} /> = <strong><Money value={c.total} /></strong>
        </p>
        {c.formula && <p className="pg-nota">{c.formula}.</p>}
        <p className="pg-nota">
          A gorjeta entra pela média dos últimos 12 meses ({c.mesesContados ?? 0} com valor)
          {c.mesesAusentes && c.mesesAusentes.length > 0 ? `; sem valor e fora da média: ${c.mesesAusentes.join(", ")}` : ""}.
          {c.descontos != null ? <> O INSS/IR do recibo (<Money value={c.descontos} />) já saiu do valor; o complemento é inteiro do funcionário, sem imposto.</> : ""}
        </p>
        <p className="pg-nota">Um título só: pague o valor inteiro deste título.</p>
      </section>
    );
  }
  return (
    <section className="modal-section">
      <h3 className="modal-section-title">Salário combinado</h3>
      {c.tipo === "PENDENTE_GORJETA" ? (
        <p className="pg-nota">
          Gorjeta do mês ainda não apurada: lançado só o líquido do extrato. Será atualizado ao fechar a gorjeta.
        </p>
      ) : (
        <>
          <p className="pg-texto">
            Líquido do extrato <Money value={c.liquidoExtrato} /> + diferença do salário combinado <Money value={c.complemento} /> = <strong><Money value={c.total} /></strong>
          </p>
          {c.combinado != null && (
            <p className="pg-nota">
              (<Money value={c.combinado} /> − adiantamento <Money value={c.adiantamento ?? 0} />) + gorjeta <Money value={c.gorjetaIntegral ?? 0} />
              {c.descontos != null && <> − descontos da folha (INSS/IR) <Money value={c.descontos} /></>} = <Money value={c.total} />
            </p>
          )}
        </>
      )}
    </section>
  );
}

/** Imposto, lançamento da Folha ou diária de extra. */
export function DetalheSimples({ titulo, historico, notice, excluirMotivo, excluindo, podeGerir, onMotivo, onExcluir, onFechar }: Props) {
  const lote = isFolhaLote(titulo);
  const tipo = isExtra(titulo) ? "Diária de extra" : isPayroll(titulo) ? "Folha de pagamento" : lote ? "Folha · lote de pagamento" : "Imposto / Guia";
  const rotuloPessoa = isExtra(titulo) ? "Pessoa" : isPayroll(titulo) ? "Funcionário" : lote ? "Título" : "Empresa";
  const podeExcluir = podeGerir && isPayroll(titulo) && estaEmAberto(titulo);
  // Folha/extra: o nome da pessoa é o que identifica; o tipo (VT, Rescisão…) vai no sobretítulo.
  const pessoal = isPayroll(titulo) || isExtra(titulo);
  const cabecalho = pessoal ? (titulo.taxCompanyName ?? titulo.supplierName) : (titulo.taxDocumentType ?? titulo.supplierName);
  const sobretitulo = pessoal && titulo.taxDocumentType ? `${tipo} · ${titulo.taxDocumentType}` : tipo;
  const cabecalhoFinal = lote ? titulo.supplierName : cabecalho;

  return (
    <Janela eyebrow={sobretitulo} titulo={cabecalhoFinal} onFechar={onFechar} ocupado={excluindo} largura="media">
      <section className="modal-section pg-sec-primeira">
        <dl className="pg-campos">
          <Campo rotulo="Status"><StatusTitulo status={titulo.status} /></Campo>
          <Campo rotulo="Vencimento">{formatDate(titulo.dueDate)}</Campo>
          <Campo rotulo="Valor"><Money value={titulo.amount ?? 0} /></Campo>
          {titulo.paidDate && <Campo rotulo="Pago em">{formatDate(titulo.paidDate)}</Campo>}
          {titulo.paidAmount && <Campo rotulo="Valor pago"><Money value={titulo.paidAmount} /></Campo>}
          {titulo.taxCompanyName && <Campo rotulo={rotuloPessoa}>{titulo.taxCompanyName}</Campo>}
          {titulo.taxCnpj && <Campo rotulo="CNPJ">{titulo.taxCnpj}</Campo>}
          {titulo.taxCompetenceDate && <Campo rotulo="Competência">{formatDate(titulo.taxCompetenceDate)}</Campo>}
          {titulo.taxDocumentType && <Campo rotulo="Tipo">{titulo.taxDocumentType}</Campo>}
          {titulo.taxDescription && <Campo rotulo="Descrição">{titulo.taxDescription}</Campo>}
          {titulo.taxDreCategoryName && <Campo rotulo="Categoria DRE">{titulo.taxDreCategoryName}</Campo>}
        </dl>
      </section>

      {titulo.salarioComposicao && <ComposicaoSalario c={titulo.salarioComposicao} />}

      {lote && (
        <section className="modal-section">
          <h3 className="modal-section-title">Pessoas neste título</h3>
          <p className="pg-nota">O valor do título é a soma delas. Retirar e devolver ficam na linha do título, na lista.</p>
          <MembrosDoLote titulo={titulo} podeGerir={false} />
        </section>
      )}

      {titulo.paymentNotes && (
        <section className="modal-section">
          <h3 className="modal-section-title">Observações</h3>
          <p className="pg-texto">{titulo.paymentNotes}</p>
        </section>
      )}

      {podeExcluir && (
        <section className="modal-section pg-excluir">
          <h3 className="modal-section-title">Não vai ser pago?</h3>
          {excluirMotivo === null ? (
            <>
              <p className="pg-nota">Exclua o lançamento da Folha que não vai ser pago (ex.: VT de quem saiu). Fica registrado com o motivo.</p>
              <Button variant="secondary" size="sm" leadingIcon={<Trash2 size={14} />} onClick={() => onMotivo("")}>
                Excluir lançamento
              </Button>
            </>
          ) : (
            <>
              <Notice notice={notice} />
              <label className="pg-campo-texto">
                <span>Motivo da exclusão *</span>
                <textarea
                  rows={2}
                  placeholder="Ex.: desligado antes do mês, VT não pago"
                  value={excluirMotivo}
                  onChange={(e) => onMotivo(e.target.value)}
                  autoFocus
                />
              </label>
              <div className="modal-actions">
                <Button variant="secondary" onClick={() => onMotivo(null)} disabled={excluindo}>Cancelar</Button>
                <Button
                  variant="danger"
                  leadingIcon={<Trash2 size={16} />}
                  disabled={excluirMotivo.trim().length < MIN_MOTIVO || excluindo}
                  onClick={onExcluir}
                >
                  {excluindo ? "Excluindo…" : "Confirmar exclusão"}
                </Button>
              </div>
            </>
          )}
        </section>
      )}

      {historico.length > 0 && (
        <section className="modal-section">
          <h3 className="modal-section-title">Histórico</h3>
          <TabelaAuditoria linhas={historico} />
        </section>
      )}
    </Janela>
  );
}
