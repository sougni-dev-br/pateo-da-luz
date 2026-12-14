import { Cake, FileText, FileUp, IdCard, Pencil, Plus, PowerOff, Printer, RefreshCw, UserCheck, UserMinus, Users, Trash2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import {
  Employee, EmployeeBirthday, EmployeeBankAccountType, EmployeeModality,
  EmployeeGender, VtDirection, VtFare, VtPeriodicity, VtType, WorkScheduleRegime,
  deleteEmployee, getEmployee, getEmployeeBirthdays, getEmployeeOptions, getEmployees, getVtFares,
  saveEmployee, setEmployeeStatus, terminateEmployee
} from "../api/client";
import { Notice, useNotice } from "../components/Notice";
import { ImpressaoAniversariantes } from "../components/pessoal/ImpressaoAniversariantes";
import { HistoricoCadastro } from "../components/pessoal/HistoricoCadastro";
import { DocumentosRegistro } from "../components/pessoal/DocumentosRegistro";
import { FichaRegistro } from "../components/pessoal/FichaRegistro";
import { FichasDoFuncionario } from "../components/pessoal/FichasDoFuncionario";
import { VinculosDialog } from "../components/pessoal/VinculosDialog";
import { fichaFormDe, fichaFormVazio, fichaParaSalvar } from "../components/pessoal/fichaRegistroForm";
import { TIPOS_DESLIGAMENTO, motivoDoDesligamento } from "../components/pessoal/desligamento";
import { ROTAS_RH, linkRescisao } from "./rh/rotasRh";
import { motivoObrigatorio, mudouCampoComHistorico, vigenciaSugeridaDoRegime, type CamposComHistorico } from "../components/pessoal/historicoCadastroFormato";
import { type FormaPagamento, OPCOES_FORMA_PAGAMENTO, camposDaForma, camposDaModalidade, dicaFormaPagamento, formaPagamentoDe } from "../components/pessoal/formaPagamento";
import { useSession } from "../context/SessionContext";
import {
  Alert, Button, EmptyState, FormField, FormGrid, FormSection,
  IconButton, Money, PanelEyebrow, RowMenu, Select, StatusBadge, SummaryCard, Switch, Table, Textarea, TextField
} from "../design-system";
import { hasPermission } from "../lib/permissions";
import { maskMoney, moneyToMasked } from "../utils/format";
import { hojeLocalIso } from "../lib/datas";

const MODALITY_LABELS: Record<EmployeeModality, string> = { CLT: "CLT", NAO_CLT: "Não-CLT" };
const REGIME_LABELS: Record<WorkScheduleRegime, string> = { SEIS_POR_UM: "6×1", CINCO_POR_DOIS: "5×2" };
const VT_TYPE_LABELS: Record<VtType, string> = {
  NENHUM: "Não recebe (mora perto)",
  TRANSPORTE_PUBLICO: "Transporte público (calculado pela escala)",
  BILHETE_MENSAL: "Bilhete mensal (valor fechado)",
  AUXILIO_COMBUSTIVEL: "Ajuda de custo"
};
const GENDER_LABELS: Record<EmployeeGender, string> = {
  NAO_INFORMADO: "Não informado",
  FEMININO: "Feminino",
  MASCULINO: "Masculino"
};
const VT_PERIODICITY_LABELS: Record<VtPeriodicity, string> = { QUINZENAL: "Quinzenal", MENSAL: "Mensal" };
const VT_DIRECTION_LABELS: Record<VtDirection, string> = { IDA: "Ida", VOLTA: "Volta" };
const ACCOUNT_TYPE_LABELS: Record<EmployeeBankAccountType, string> = {
  CONTA_CORRENTE: "Conta Corrente", POUPANCA: "Poupança", CAIXA: "Caixa",
  CARTEIRA: "Carteira", CARTAO: "Cartão", OUTROS: "Outros"
};
const PIX_TYPE_LABELS: Record<string, string> = {
  "": "—", CPF: "CPF", EMAIL: "E-mail", TELEFONE: "Telefone", ALEATORIA: "Aleatória"
};
// Sugestões iniciais dos comboboxes. O usuário pode escolher uma ou digitar
// qualquer valor novo — os valores já usados vêm do backend e se somam aqui.
const DEFAULT_SECTORS = ["Cozinha", "Salão/Bar", "Pizzaria", "Buffet/Pia/Deliv", "Administrativo"];
const DEFAULT_POSITIONS = [
  "Gerente", "Sub. Gerente", "Gerente de salão", "Líder de salão", "Garçom", "Cozinheiro",
  "Auxiliar de cozinha", "Pizzaiolo", "Chapeiro", "Caixa", "Copeiro", "Auxiliar de limpeza"
];
function mergeSuggestions(defaults: string[], used: string[]) {
  return Array.from(new Set([...defaults, ...used]));
}

function toOptions<T extends string>(labels: Record<T, string>) {
  return (Object.entries(labels) as [T, string][]).map(([value, label]) => ({ value, label }));
}

function applyCpfMask(v: string) {
  return v.replace(/\D/g, "").slice(0, 11)
    .replace(/^(\d{3})(\d)/, "$1.$2")
    .replace(/^(\d{3})\.(\d{3})(\d)/, "$1.$2.$3")
    .replace(/\.(\d{3})(\d)/, ".$1-$2");
}
function applyPhoneMask(v: string) {
  const c = v.replace(/\D/g, "").slice(0, 11);
  if (c.length <= 10) return c.replace(/^(\d{2})(\d{4})(\d)/, "($1) $2-$3").replace(/^(\d{2})(\d)/, "($1) $2");
  return c.replace(/^(\d{2})(\d{5})(\d)/, "($1) $2-$3");
}
function applyZipMask(v: string) {
  return v.replace(/\D/g, "").slice(0, 8).replace(/^(\d{5})(\d)/, "$1-$2");
}
function toDateInput(iso: string | null) {
  return iso ? iso.slice(0, 10) : "";
}
function calcAge(birth: string | null): number | null {
  if (!birth) return null;
  const b = new Date(birth);
  if (isNaN(b.getTime())) return null;
  const now = new Date();
  let age = now.getFullYear() - b.getFullYear();
  const m = now.getMonth() - b.getMonth();
  if (m < 0 || (m === 0 && now.getDate() < b.getDate())) age -= 1;
  return age;
}
function moneyBr(v: string | number) {
  return Number(v).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
}
function moneyToNumberString(s: string) {
  const t = s.trim();
  if (!t) return "";
  return t.includes(",") ? t.replace(/\./g, "").replace(",", ".") : t;
}
function fullName(e: { firstName: string; lastName: string }) {
  return `${e.firstName} ${e.lastName}`.trim();
}
const MONTHS = ["Janeiro", "Fevereiro", "Março", "Abril", "Maio", "Junho", "Julho", "Agosto", "Setembro", "Outubro", "Novembro", "Dezembro"];

const CANON_SECTORS = ["Liderança", "Cozinha", "Salão", "Pia", "Pizzaria"];
const CANON_SUBGROUPS = ["Quente", "Fria", "Buffet", "Bar", "Atendente", "Manhã", "Tarde"];

const emptyEmployee = {
  id: "", firstName: "", lastName: "", displayName: "", cpf: "", rg: "", pis: "", birthDate: "", phone: "", email: "",
  zipCode: "", address: "", addressNumber: "", addressComplement: "", neighborhood: "", city: "", state: "",
  bankName: "", bankAgency: "", bankAccount: "", bankAccountDigit: "", bankAccountType: "CONTA_CORRENTE" as EmployeeBankAccountType,
  gender: "NAO_INFORMADO" as EmployeeGender,
  pixKeyType: "", pixKey: "", sector: "", subgroup: "", position: "", baseSalary: "", salarioCombinado: "", salarioCombinadoMotivo: "", tetoIrGorjeta: "", recebeAdiantamento: false, pagamentoQuinzenal: false, shiftStart: "", shiftEnd: "",
  modality: "CLT" as EmployeeModality, scheduleRegime: "CINCO_POR_DOIS" as WorkScheduleRegime, includeInSchedule: true, registraPonto: true, recebeDecimoTerceiro: true, admissionDate: "", admissaoCarteira: "", decimoTerceiroInicio: "",
  // Entra na gorjeta em: cadastro novo nasce vazio (em teste).
  inicioGorjeta: "",
  vtType: "TRANSPORTE_PUBLICO" as VtType, vtPeriodicity: "QUINZENAL" as VtPeriodicity,
  vtFixedAmount: "", vtMonthlyFareId: "", notes: "",
  vtLegs: [] as Array<{ direction: VtDirection; fareId: string }>,
  ficha: fichaFormVazio,
  // Como a ficha estava ao abrir: ao salvar só vai o que mudou (não apaga o que veio da importação).
  fichaOriginal: fichaFormVazio,
  // Histórico do cadastro: a partir de quando vale a mudança de salário, vínculo ou cargo.
  vigenteDesde: "", motivoAlteracao: ""
};

// Um ano à frente é o limite do backend para "vale a partir de".
function umAnoAFrente(): string {
  const d = new Date();
  d.setFullYear(d.getFullYear() + 1);
  return hojeLocalIso(d);
}

export function Funcionarios() {
  const { user } = useSession();
  const canEdit = hasPermission(user, "employees", "edit");
  const { notice, setNotice } = useNotice();

  const [employees, setEmployees] = useState<Employee[]>([]);
  const [search, setSearch] = useState("");
  const [includeInactive, setIncludeInactive] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [showForm, setShowForm] = useState(false);
  const [form, setForm] = useState(emptyEmployee);
  const [saving, setSaving] = useState(false);
  // Os campos com histórico como vieram do banco: mudou algum, a ficha pede "vale a partir de".
  const [original, setOriginal] = useState<CamposComHistorico | null>(null);

  const [birthdays, setBirthdays] = useState<EmployeeBirthday[]>([]);
  // Tarifas ativas: alimentam o seletor de cada perna do trajeto.
  const [fares, setFares] = useState<VtFare[]>([]);
  const [showBirthdays, setShowBirthdays] = useState(false);
  const [printingBirthdays, setPrintingBirthdays] = useState(false);
  const [options, setOptions] = useState<{ sectors: string[]; positions: string[] }>({ sectors: [], positions: [] });

  const [vinculosDe, setVinculosDe] = useState<Employee | null>(null);
  const [terminating, setTerminating] = useState<Employee | null>(null);
  const [terminationForm, setTerminationForm] = useState({ terminationDate: "", terminationType: "", terminationNote: "" });
  const [terminationError, setTerminationError] = useState<string | null>(null);
  const [terminatingBusy, setTerminatingBusy] = useState(false);

  const navigate = useNavigate();
  const [motivoCombinadoTocado, setMotivoCombinadoTocado] = useState(false);
  // Motivo da alteração retroativa: só acusa o campo vazio depois de tentar salvar.
  const [motivoRetroTocado, setMotivoRetroTocado] = useState(false);
  // Atalho antigo ?rescisao=<id>: a rescisão agora é a tela RH → Rescisões.
  const [searchParams, setSearchParams] = useSearchParams();
  const rescisaoPedida = searchParams.get("rescisao");
  // Vindo da ficha cadastral concluída: abre o cadastro da pessoa direto.
  const funcionarioPedido = searchParams.get("funcionario");
  useEffect(() => {
    if (rescisaoPedida) navigate(linkRescisao(rescisaoPedida), { replace: true });
  }, [rescisaoPedida, navigate]);

  const [deletingEmp, setDeletingEmp] = useState<Employee | null>(null);
  const [deleteReason, setDeleteReason] = useState("");
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const currentMonth = new Date().getMonth() + 1;

  async function loadEmployees() {
    setLoading(true);
    setError(null);
    try {
      setEmployees(await getEmployees({ search: search || undefined, includeInactive }));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Erro ao carregar funcionários.");
    } finally {
      setLoading(false);
    }
  }

  function loadOptions() {
    getEmployeeOptions().then(setOptions).catch(() => undefined);
  }

  useEffect(() => { void loadEmployees(); }, [search, includeInactive]);
  const abertoPelaUrl = useRef<string | null>(null);
  useEffect(() => {
    if (!funcionarioPedido || abertoPelaUrl.current === funcionarioPedido || loading) return;
    abertoPelaUrl.current = funcionarioPedido;
    // Fora da lista atual (inativo, ou filtrado pela busca): busca o cadastro direto pelo id.
    const daLista = employees.find((x) => x.id === funcionarioPedido);
    (daLista ? Promise.resolve(daLista) : getEmployee(funcionarioPedido))
      .then((alvo) => openEdit(alvo))
      .catch(() => setError("Funcionário da ficha não encontrado (pode ter sido excluído)."));
    // Tira o parâmetro do endereço: recarregar a página não reabre o cadastro.
    setSearchParams((atual) => { const p = new URLSearchParams(atual); p.delete("funcionario"); return p; }, { replace: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [funcionarioPedido, employees, loading]);
  useEffect(() => { getEmployeeBirthdays(currentMonth).then(setBirthdays).catch(() => setBirthdays([])); }, [currentMonth]);
  useEffect(() => { loadOptions(); }, []);
  // Inclui INATIVAS de proposito: se o trajeto de alguem aponta para uma tarifa
  // desligada, a tela precisa mostrar isso. Carregando so as ativas, a perna
  // some do seletor e o custo do dia aparece menor do que o vale vai sair.
  useEffect(() => { getVtFares(true).then(setFares).catch(() => setFares([])); }, []);

  const sectorSuggestions = mergeSuggestions(DEFAULT_SECTORS, options.sectors);
  const positionSuggestions = mergeSuggestions(DEFAULT_POSITIONS, options.positions);

  function openNew() {
    setForm(emptyEmployee);
    setOriginal(null);
    setShowForm(true);
    setMotivoCombinadoTocado(false);
    setMotivoRetroTocado(false);
    setError(null);
  }

  function openEdit(e: Employee) {
    setForm({
      id: e.id, firstName: e.firstName, lastName: e.lastName, displayName: e.displayName ?? "", cpf: applyCpfMask(e.cpf),
      rg: e.rg ?? "", pis: e.pis ?? "", birthDate: toDateInput(e.birthDate),
      phone: e.phone ?? "", email: e.email ?? "",
      zipCode: e.zipCode ?? "", address: e.address ?? "", addressNumber: e.addressNumber ?? "",
      addressComplement: e.addressComplement ?? "", neighborhood: e.neighborhood ?? "",
      city: e.city ?? "", state: e.state ?? "",
      bankName: e.bankName ?? "", bankAgency: e.bankAgency ?? "", bankAccount: e.bankAccount ?? "",
      bankAccountDigit: e.bankAccountDigit ?? "", bankAccountType: e.bankAccountType,
      gender: e.gender ?? "NAO_INFORMADO",
      pixKeyType: e.pixKeyType ?? "", pixKey: e.pixKey ?? "",
      sector: e.sector ?? "", subgroup: e.subgroup ?? "", position: e.position ?? "", baseSalary: moneyToMasked(e.baseSalary),
      salarioCombinado: moneyToMasked(e.salarioCombinado ?? null), salarioCombinadoMotivo: e.salarioCombinadoMotivo ?? "",
      tetoIrGorjeta: moneyToMasked(e.tetoIrGorjeta ?? null),
      recebeAdiantamento: e.recebeAdiantamento ?? false, pagamentoQuinzenal: e.pagamentoQuinzenal ?? false,
      shiftStart: e.shiftStart ?? "", shiftEnd: e.shiftEnd ?? "",
      modality: e.modality, scheduleRegime: e.scheduleRegime, includeInSchedule: e.includeInSchedule ?? true, registraPonto: e.registraPonto ?? true, recebeDecimoTerceiro: e.recebeDecimoTerceiro ?? true, admissionDate: toDateInput(e.admissionDate), admissaoCarteira: toDateInput(e.admissaoCarteira ?? null), decimoTerceiroInicio: toDateInput(e.decimoTerceiroInicio ?? null),
      inicioGorjeta: toDateInput(e.inicioGorjeta ?? null),
      vtType: e.vtType, vtPeriodicity: e.vtPeriodicity,
      vtFixedAmount: moneyToMasked(e.vtFixedAmount), vtMonthlyFareId: e.vtMonthlyFareId ?? "", notes: e.notes ?? "",
      vtLegs: (e.vtLegs ?? []).map((l) => ({ direction: l.direction, fareId: l.fareId })),
      ficha: fichaFormDe(e),
      fichaOriginal: fichaFormDe(e),
      vigenteDesde: hojeLocalIso(), motivoAlteracao: ""
    });
    setOriginal({
      baseSalary: moneyToMasked(e.baseSalary), salarioCombinado: moneyToMasked(e.salarioCombinado ?? null),
      tetoIrGorjeta: moneyToMasked(e.tetoIrGorjeta ?? null),
      modality: e.modality, position: e.position ?? "", recebeAdiantamento: e.recebeAdiantamento ?? false,
      pagamentoQuinzenal: e.pagamentoQuinzenal ?? false,
      inicioGorjeta: toDateInput(e.inicioGorjeta ?? null),
      scheduleRegime: e.scheduleRegime,
      shiftStart: e.shiftStart ?? "", shiftEnd: e.shiftEnd ?? "",
    });
    setShowForm(true);
    setMotivoCombinadoTocado(false);
    setMotivoRetroTocado(false);
    setError(null);
  }

  async function handleSave() {
    if (!form.firstName.trim()) return void setError("Nome é obrigatório.");
    if (!form.lastName.trim()) return void setError("Sobrenome é obrigatório.");
    if (!form.cpf.trim()) return void setError("CPF é obrigatório.");
    if (form.modality === "CLT" && form.salarioCombinado && form.salarioCombinadoMotivo.trim().length < 5) {
      setMotivoCombinadoTocado(true);
      return void setError("Explique o salário combinado (pelo menos 5 letras) — campo na seção Trabalho.");
    }
    if (exigeMotivo && !form.motivoAlteracao.trim()) {
      setMotivoRetroTocado(true);
      return void setError("Alteração com data retroativa muda cálculos de meses passados: informe o motivo — campo na seção Trabalho.");
    }
    setSaving(true);
    setError(null);
    try {
      await saveEmployee({
        id: form.id || undefined,
        firstName: form.firstName.trim(),
        lastName: form.lastName.trim(),
        displayName: form.displayName.trim() || undefined,
        cpf: form.cpf,
        rg: form.rg || undefined,
        pis: form.pis || undefined,
        birthDate: form.birthDate || undefined,
        gender: form.gender,
        phone: form.phone || undefined,
        email: form.email || undefined,
        zipCode: form.zipCode || undefined,
        address: form.address || undefined,
        addressNumber: form.addressNumber || undefined,
        addressComplement: form.addressComplement || undefined,
        neighborhood: form.neighborhood || undefined,
        city: form.city || undefined,
        state: form.state || undefined,
        bankName: form.bankName || undefined,
        bankAgency: form.bankAgency || undefined,
        bankAccount: form.bankAccount || undefined,
        bankAccountDigit: form.bankAccountDigit || undefined,
        bankAccountType: form.bankAccountType,
        pixKeyType: form.pixKeyType || undefined,
        pixKey: form.pixKey || undefined,
        sector: form.sector || undefined,
        subgroup: form.subgroup || undefined,
        position: form.position || undefined,
        baseSalary: form.baseSalary ? moneyToNumberString(form.baseSalary) : undefined,
        // Só vale para CLT; para quem não é, o campo não vai e o gravado fica como está.
        ...(form.modality === "CLT" ? {
          salarioCombinado: form.salarioCombinado ? moneyToNumberString(form.salarioCombinado) : null,
          salarioCombinadoMotivo: form.salarioCombinado ? form.salarioCombinadoMotivo.trim() : null,
          tetoIrGorjeta: form.tetoIrGorjeta ? moneyToNumberString(form.tetoIrGorjeta) : null,
        } : {}),
        recebeAdiantamento: form.recebeAdiantamento,
        pagamentoQuinzenal: form.pagamentoQuinzenal,
        shiftStart: form.shiftStart || undefined,
        shiftEnd: form.shiftEnd || undefined,
        modality: form.modality,
        scheduleRegime: form.scheduleRegime,
        includeInSchedule: form.includeInSchedule,
        registraPonto: form.registraPonto,
        recebeDecimoTerceiro: form.recebeDecimoTerceiro,
        admissionDate: form.admissionDate || undefined,
        admissaoCarteira: form.admissaoCarteira || null,
        decimoTerceiroInicio: form.decimoTerceiroInicio || null,
        inicioGorjeta: form.inicioGorjeta || null,
        vtType: form.vtType,
        vtPeriodicity: form.vtPeriodicity,
        // Cada configuração de VT só é enviada quando o tipo escolhido a usa.
        // Campo ausente = o backend preserva o que está gravado. Assim, passear
        // pelos tipos de VT na tela e salvar não apaga o trajeto, a tarifa
        // mensal nem o valor da ajuda de custo de quem já estava configurado.
        vtLegs: form.vtType === "TRANSPORTE_PUBLICO" ? form.vtLegs : undefined,
        vtMonthlyFareId: form.vtType === "BILHETE_MENSAL" ? (form.vtMonthlyFareId || null) : undefined,
        vtFixedAmount: form.vtType === "AUXILIO_COMBUSTIVEL"
          ? (form.vtFixedAmount ? moneyToNumberString(form.vtFixedAmount) : null)
          : undefined,
        notes: form.notes || undefined,
        ...fichaParaSalvar(form.ficha, form.fichaOriginal),
        ...(pedeVigencia ? { vigenteDesde: form.vigenteDesde || undefined, motivoAlteracao: form.motivoAlteracao.trim() || undefined } : {})
      });
      setNotice({ tone: "success", message: form.id ? "Funcionário atualizado." : "Funcionário cadastrado." });
      setShowForm(false);
      await loadEmployees();
      loadOptions();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Erro ao salvar funcionário.");
    } finally {
      setSaving(false);
    }
  }

  async function handleToggleStatus(e: Employee) {
    try {
      await setEmployeeStatus(e.id, !e.isActive);
      setNotice({ tone: "success", message: e.isActive ? "Funcionário inativado." : "Funcionário reativado." });
      await loadEmployees();
    } catch (err) {
      setNotice({ tone: "error", message: err instanceof Error ? err.message : "Erro ao alterar status." });
    }
  }

  function openTerminate(e: Employee) {
    setTerminating(e);
    setTerminationForm({ terminationDate: hojeLocalIso(), terminationType: "", terminationNote: "" });
    setTerminationError(null);
  }

  async function handleTerminate() {
    if (!terminating) return;
    if (!terminationForm.terminationDate) { setTerminationError("Informe a data do desligamento."); return; }
    if (!terminationForm.terminationType) { setTerminationError("Selecione o tipo de desligamento."); return; }
    const reason = motivoDoDesligamento(terminationForm.terminationType, terminationForm.terminationNote);
    setTerminationError(null);
    setTerminatingBusy(true);
    try {
      await terminateEmployee(terminating.id, terminationForm.terminationDate, reason);
      setNotice({ tone: "success", message: "Desligamento registrado." });
      setTerminating(null);
      await loadEmployees();
    } catch (err) {
      setNotice({ tone: "error", message: err instanceof Error ? err.message : "Erro ao registrar desligamento." });
    } finally {
      setTerminatingBusy(false);
    }
  }

  function openRescisao(e: Employee) {
    navigate(linkRescisao(e.id));
  }


  function openDelete(e: Employee) {
    setDeletingEmp(e);
    setDeleteReason("");
    setDeleteError(null);
  }

  async function confirmDelete() {
    if (!deletingEmp) return;
    if (deleteReason.trim().length < 3) { setDeleteError("Informe a justificativa da exclusão (mín. 3 caracteres)."); return; }
    setDeleteError(null);
    setDeleteBusy(true);
    try {
      await deleteEmployee(deletingEmp.id, deleteReason.trim());
      setNotice({ tone: "success", message: "Funcionário excluído." });
      setDeletingEmp(null);
      await loadEmployees();
    } catch (err) {
      setDeleteError(err instanceof Error ? err.message : "Erro ao excluir.");
    } finally {
      setDeleteBusy(false);
    }
  }

  const pedeVigencia = Boolean(form.id) && mudouCampoComHistorico(original, form);
  // Regra do backend (o PUT responde 400 sem motivo); a tela só antecipa.
  const exigeMotivo = pedeVigencia && motivoObrigatorio(original, form, form.vigenteDesde, hojeLocalIso());
  const isPublicVt = form.vtType === "TRANSPORTE_PUBLICO";
  const isFuelVt = form.vtType === "AUXILIO_COMBUSTIVEL";
  const isMonthlyPass = form.vtType === "BILHETE_MENSAL";

  // Só tarifas por viagem entram no trajeto; bilhete mensal é outro tipo de VT.
  const tripFares = fares.filter((f) => f.basis === "VIAGEM" && f.isActive);
  // O seletor lista as ativas + a inativa que ESTA no trajeto (rotulada), para
  // ela nao sumir da tela e deixar o campo em branco sem explicacao.
  const fareOptions = fares
    .filter((f) => f.basis === "VIAGEM" && (f.isActive || form.vtLegs.some((l) => l.fareId === f.id)))
    .map((f) => ({ value: f.id, label: `${f.name} — ${moneyBr(f.amount)}${f.isActive ? "" : " (inativa)"}` }));
  const fareById = new Map(fares.map((f) => [f.id, f]));

  // Prévia do custo do dia enquanto ele monta o trajeto: é o número que ele
  // confere de cabeça contra o que paga hoje, antes de fechar a quinzena.
  const dayCost = (isSunday: boolean) =>
    form.vtLegs.reduce((total, leg) => {
      const fare = fareById.get(leg.fareId);
      if (!fare) return total;
      // No domingo a tarifa pode zerar (ônibus) ou apenas CAIR (a integração vira
      // a tarifa do metrô). Por isso é um valor, não um "pula esta perna".
      if (isSunday && fare.sundayAmount != null) return total + Number(fare.sundayAmount);
      return total + Number(fare.amount);
    }, 0);
  const normalDayCost = dayCost(false);
  const sundayDayCost = dayCost(true);

  // As pernas de um sentido são mexidas pelo índice DENTRO do sentido; a lista
  // guardada é única, então traduzimos para o índice global antes de alterar.
  function legIndex(direction: VtDirection, indexInDirection: number): number {
    let seen = -1;
    for (let i = 0; i < form.vtLegs.length; i++) {
      if (form.vtLegs[i].direction !== direction) continue;
      seen += 1;
      if (seen === indexInDirection) return i;
    }
    return -1;
  }

  function addLeg(direction: VtDirection) {
    const first = tripFares[0];
    if (!first) return;
    setForm({ ...form, vtLegs: [...form.vtLegs, { direction, fareId: first.id }] });
  }

  function setLegFare(direction: VtDirection, indexInDirection: number, fareId: string) {
    const i = legIndex(direction, indexInDirection);
    if (i < 0) return;
    setForm({ ...form, vtLegs: form.vtLegs.map((l, idx) => (idx === i ? { ...l, fareId } : l)) });
  }

  function removeLeg(direction: VtDirection, indexInDirection: number) {
    const i = legIndex(direction, indexInDirection);
    if (i < 0) return;
    setForm({ ...form, vtLegs: form.vtLegs.filter((_, idx) => idx !== i) });
  }

  return (
    <div className="stack">
      <Notice notice={notice} />

      {!loading && employees.length > 0 && (
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(158px, 1fr))", gap: 12 }}>
          <SummaryCard label="Funcionários" value={employees.length} icon={<Users size={18} />} />
          <SummaryCard label="Ativos" value={employees.filter((e) => e.isActive).length} tone="success" icon={<UserCheck size={18} />} />
          <SummaryCard label={`Aniversariantes de ${MONTHS[currentMonth - 1]}`} value={birthdays.length} tone="info" icon={<Cake size={18} />} />
        </div>
      )}

      {/* Aniversariantes do mês */}
      <section className="panel">
        <div className="section-heading">
          <div>
            <PanelEyebrow>RH</PanelEyebrow>
            <h2 style={{ display: "flex", alignItems: "center", gap: 8 }}>
              <Cake size={18} /> Aniversariantes de {MONTHS[currentMonth - 1]}
              {birthdays.length > 0 && <StatusBadge tone="info">{birthdays.length}</StatusBadge>}
            </h2>
          </div>
          <div style={{ display: "flex", gap: 8 }}>
            <Button variant="secondary" onClick={() => setPrintingBirthdays(true)}>
              <Printer size={16} /> Imprimir
            </Button>
            <Button variant="secondary" onClick={() => setShowBirthdays((v) => !v)}>
              {showBirthdays ? "Ocultar" : "Ver"}
            </Button>
          </div>
        </div>
        {showBirthdays && (
          birthdays.length === 0
            ? <div style={{ color: "var(--muted)", padding: "4px 0" }}>Nenhum aniversariante neste mês.</div>
            : (
              <div style={{ display: "flex", flexWrap: "wrap", gap: 10 }}>
                {birthdays.map((b) => (
                  <div key={b.id} style={{ display: "flex", alignItems: "center", gap: 8, padding: "8px 12px", border: "1px solid var(--border)", borderRadius: 10 }}>
                    <strong>dia {toDateInput(b.birthDate).slice(8, 10)}</strong>
                    <span>{fullName(b)}</span>
                    {b.sector && <span style={{ color: "var(--muted)", fontSize: "0.85em" }}>· {b.sector}</span>}
                  </div>
                ))}
              </div>
            )
        )}
      </section>

      {printingBirthdays && (
        <ImpressaoAniversariantes mesInicial={currentMonth} onClose={() => setPrintingBirthdays(false)} />
      )}

      {/* Formulário */}
      {showForm && (
        <section className="panel">
          <div className="section-heading">
            <div>
              <PanelEyebrow>Cadastro de funcionário</PanelEyebrow>
              <h2>{form.id ? `Editar — ${form.firstName} ${form.lastName}` : "Novo funcionário"}</h2>
            </div>
            <Button variant="secondary" onClick={() => setShowForm(false)}>Fechar</Button>
          </div>
          {error && <Alert tone="error">{error}</Alert>}
          <div className="stack">
            <datalist id="employee-sectors">{Array.from(new Set([...CANON_SECTORS, ...sectorSuggestions])).map((s) => <option key={s} value={s} />)}</datalist>
            <datalist id="employee-subgroups">{CANON_SUBGROUPS.map((s) => <option key={s} value={s} />)}</datalist>
            <datalist id="employee-positions">{positionSuggestions.map((p) => <option key={p} value={p} />)}</datalist>
            <FormSection title="Dados pessoais">
              <FormGrid cols={4}>
                <FormField label="Nome" required>
                  <TextField value={form.firstName} onChange={(e) => setForm({ ...form, firstName: e.target.value })} />
                </FormField>
                <FormField label="Sobrenome" required>
                  <TextField value={form.lastName} onChange={(e) => setForm({ ...form, lastName: e.target.value })} />
                </FormField>
                <FormField label="Nome completo" hint="como está na carteira de trabalho; em branco, vale Nome + Sobrenome">
                  <TextField
                    value={form.ficha.nomeCompleto}
                    onChange={(e) => setForm({ ...form, ficha: { ...form.ficha, nomeCompleto: e.target.value } })}
                    placeholder="Ex.: Maria de Souza Lima"
                    maxLength={120}
                  />
                </FormField>
                <FormField label="Como quero ser chamado" hint="Nome que aparece na escala">
                  <TextField value={form.displayName} onChange={(e) => setForm({ ...form, displayName: e.target.value })} placeholder={form.firstName || "Ex.: Maria"} />
                </FormField>
                <FormField label="CPF" required>
                  <TextField value={form.cpf} onChange={(e) => setForm({ ...form, cpf: applyCpfMask(e.target.value) })} placeholder="000.000.000-00" maxLength={14} />
                </FormField>
                <FormField label="RG">
                  <TextField value={form.rg} onChange={(e) => setForm({ ...form, rg: e.target.value })} />
                </FormField>
                <FormField label="PIS / NIS">
                  <TextField value={form.pis} onChange={(e) => setForm({ ...form, pis: e.target.value })} />
                </FormField>
                <FormField label="Nascimento" hint={calcAge(form.birthDate) != null ? `${calcAge(form.birthDate)} anos` : undefined}>
                  <TextField type="date" value={form.birthDate} onChange={(e) => setForm({ ...form, birthDate: e.target.value })} />
                </FormField>
                <FormField label="Sexo" hint="usado na regra de folga dominical (CLT art. 386)">
                  <Select
                    value={form.gender}
                    onChange={(e) => setForm({ ...form, gender: e.target.value as EmployeeGender })}
                    options={toOptions(GENDER_LABELS)}
                  />
                </FormField>
                <FormField label="Telefone">
                  <TextField value={form.phone} onChange={(e) => setForm({ ...form, phone: applyPhoneMask(e.target.value) })} placeholder="(00) 00000-0000" maxLength={15} />
                </FormField>
                <FormField label="E-mail">
                  <TextField type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} />
                </FormField>
              </FormGrid>
            </FormSection>

            <FormSection title="Endereço">
              <FormGrid cols={4}>
                <FormField label="CEP">
                  <TextField value={form.zipCode} onChange={(e) => setForm({ ...form, zipCode: applyZipMask(e.target.value) })} placeholder="00000-000" maxLength={9} />
                </FormField>
                <div className="ds-form-grid-span-all">
                  <FormField label="Logradouro">
                    <TextField value={form.address} onChange={(e) => setForm({ ...form, address: e.target.value })} />
                  </FormField>
                </div>
                <FormField label="Número">
                  <TextField value={form.addressNumber} onChange={(e) => setForm({ ...form, addressNumber: e.target.value })} />
                </FormField>
                <FormField label="Complemento">
                  <TextField value={form.addressComplement} onChange={(e) => setForm({ ...form, addressComplement: e.target.value })} />
                </FormField>
                <FormField label="Bairro">
                  <TextField value={form.neighborhood} onChange={(e) => setForm({ ...form, neighborhood: e.target.value })} />
                </FormField>
                <FormField label="Cidade">
                  <TextField value={form.city} onChange={(e) => setForm({ ...form, city: e.target.value })} />
                </FormField>
                <FormField label="UF">
                  <TextField value={form.state} onChange={(e) => setForm({ ...form, state: e.target.value.toUpperCase().slice(0, 2) })} maxLength={2} placeholder="SP" />
                </FormField>
              </FormGrid>
            </FormSection>

            <DocumentosRegistro value={form.ficha} onChange={(ficha) => setForm({ ...form, ficha })} />

            <FormSection title="Dados bancários">
              <FormGrid cols={4}>
                <FormField label="Banco">
                  <TextField value={form.bankName} onChange={(e) => setForm({ ...form, bankName: e.target.value })} />
                </FormField>
                <FormField label="Agência">
                  <TextField value={form.bankAgency} onChange={(e) => setForm({ ...form, bankAgency: e.target.value })} />
                </FormField>
                <FormField label="Conta">
                  <TextField value={form.bankAccount} onChange={(e) => setForm({ ...form, bankAccount: e.target.value })} />
                </FormField>
                <FormField label="Dígito">
                  <TextField value={form.bankAccountDigit} onChange={(e) => setForm({ ...form, bankAccountDigit: e.target.value.slice(0, 2) })} maxLength={2} />
                </FormField>
                <FormField label="Tipo de conta">
                  <Select value={form.bankAccountType} onChange={(e) => setForm({ ...form, bankAccountType: e.target.value as EmployeeBankAccountType })} options={toOptions(ACCOUNT_TYPE_LABELS)} />
                </FormField>
                <FormField label="Tipo da chave PIX">
                  <Select value={form.pixKeyType} onChange={(e) => setForm({ ...form, pixKeyType: e.target.value })} options={toOptions(PIX_TYPE_LABELS)} />
                </FormField>
                <div className="ds-form-grid-span-all">
                  <FormField label="Chave PIX">
                    <TextField value={form.pixKey} onChange={(e) => setForm({ ...form, pixKey: e.target.value })} placeholder="CPF, e-mail, telefone ou chave aleatória" />
                  </FormField>
                </div>
              </FormGrid>
            </FormSection>

            <FormSection title="Trabalho">
              <FormGrid cols={4}>
                <FormField label="Setor" hint="Escolha ou digite um novo">
                  <TextField value={form.sector} onChange={(e) => setForm({ ...form, sector: e.target.value })} list="employee-sectors" placeholder="Ex.: Cozinha, Salão, Pia…" />
                </FormField>
                <FormField label="Praça / subgrupo" hint="Ex.: Quente, Fria, Buffet, Bar…">
                  <TextField value={form.subgroup} onChange={(e) => setForm({ ...form, subgroup: e.target.value })} list="employee-subgroups" placeholder="Ex.: Praça Quente" />
                </FormField>
                <FormField label="Cargo" hint="Escolha ou digite um novo">
                  <TextField value={form.position} onChange={(e) => setForm({ ...form, position: e.target.value })} list="employee-positions" placeholder="Ex.: Líder de salão" />
                </FormField>
                <FormField label="Salário base">
                  <TextField value={form.baseSalary} onChange={(e) => setForm({ ...form, baseSalary: maskMoney(e.target.value) })} placeholder="0,00" inputMode="numeric" />
                </FormField>
                <FormField label="Modalidade">
                  <Select value={form.modality} onChange={(e) => setForm({ ...form, ...camposDaModalidade(e.target.value as EmployeeModality, form) })} options={toOptions(MODALITY_LABELS)} />
                </FormField>
                {form.modality === "CLT" && (
                  <>
                    <FormField label="Salário combinado" hint="quem ganha acima do registrado; na folha de líquidos recebe o combinado − adiantamento + gorjeta. Vazio = não tem">
                      <TextField value={form.salarioCombinado} onChange={(e) => setForm({ ...form, salarioCombinado: maskMoney(e.target.value) })} placeholder="0,00" inputMode="numeric" aria-label="Salário combinado" />
                    </FormField>
                    {form.salarioCombinado && (
                      <div className="ds-form-grid-span-all">
                        <FormField label="Motivo do salário combinado" required hint="por que ganha acima do registrado"
                          error={motivoCombinadoTocado && form.salarioCombinadoMotivo.trim().length < 5 ? "Explique em pelo menos 5 letras." : undefined}>
                          <TextField value={form.salarioCombinadoMotivo} onChange={(e) => setForm({ ...form, salarioCombinadoMotivo: e.target.value })}
                            onBlur={() => setMotivoCombinadoTocado(true)} placeholder="Ex.: salário acertado acima do registrado" maxLength={300} />
                        </FormField>
                      </div>
                    )}
                    <FormField label="Teto do IR para a gorjeta informada"
                      hint="A gorjeta enviada à contabilidade será o teto menos o salário registrado. A pessoa continua recebendo a gorjeta dos pontos. Vazio = envia a gorjeta dos pontos">
                      <TextField value={form.tetoIrGorjeta} onChange={(e) => setForm({ ...form, tetoIrGorjeta: maskMoney(e.target.value) })} placeholder="0,00" inputMode="numeric" aria-label="Teto do IR para a gorjeta informada" />
                    </FormField>
                  </>
                )}
                {form.modality === "NAO_CLT" ? (
                  <FormField label="Forma de pagamento" hint={dicaFormaPagamento(formaPagamentoDe(form))}>
                    <Select value={formaPagamentoDe(form)}
                      onChange={(e) => setForm({ ...form, ...camposDaForma(e.target.value as FormaPagamento) })}
                      aria-label="Forma de pagamento" options={OPCOES_FORMA_PAGAMENTO} />
                  </FormField>
                ) : (
                  <FormField label="Adiantamento salarial"
                    hint="só informativo: o adiantamento de quem é registrado vem do extrato da contabilidade">
                    {/* Registrado não recebe por quinzena: escolher aqui desmarca a quinzena (o backend recusa as duas). */}
                    <Select value={form.recebeAdiantamento ? "S" : "N"}
                      onChange={(e) => setForm({ ...form, recebeAdiantamento: e.target.value === "S", pagamentoQuinzenal: false })}
                      aria-label="Adiantamento salarial"
                      options={[{ value: "S", label: "Recebe adiantamento salarial" }, { value: "N", label: "Recebe só no pagamento" }]} />
                  </FormField>
                )}
                <FormField label="Regime de escala" hint={form.scheduleRegime === "SEIS_POR_UM" ? "o Pateo está em 5×2 desde 01/12/2026 (EC 141/2026): dois descansos por semana" : undefined}>
                  <Select value={form.scheduleRegime} options={toOptions(REGIME_LABELS)}
                    onChange={(e) => {
                      const regime = e.target.value as WorkScheduleRegime;
                      // 6×1 → 5×2 antes de 01/12/2026: sugere a data do início da 5×2 no Pateo no "vale a partir de".
                      const sugerida = vigenciaSugeridaDoRegime(original?.scheduleRegime, regime, hojeLocalIso());
                      setForm({ ...form, scheduleRegime: regime, ...(sugerida ? { vigenteDesde: sugerida } : {}) });
                    }} />
                </FormField>
                <FormField label="Entra na escala" hint="desligue p/ quem não tem escala (gerência/administrativo) ou p/ tirar um desligado da escala do mês em que saiu">
                  <div style={{ display: "flex", alignItems: "center", gap: 8, minHeight: 38 }}>
                    <Switch checked={form.includeInSchedule} onChange={(v) => setForm({ ...form, includeInSchedule: v })} label="Entra na escala" />
                    <span style={{ fontSize: 13, color: "var(--muted)" }}>{form.includeInSchedule ? "Sim" : "Não"}</span>
                  </div>
                </FormField>
                <FormField label="Bate ponto" hint="desligue p/ quem não registra ponto (ex.: horário fixo de escritório): some da apuração do RH > Ponto">
                  <div style={{ display: "flex", alignItems: "center", gap: 8, minHeight: 38 }}>
                    <Switch checked={form.registraPonto} onChange={(v) => setForm({ ...form, registraPonto: v })} label="Bate ponto" />
                    <span style={{ fontSize: 13, color: "var(--muted)" }}>{form.registraPonto ? "Sim" : "Não"}</span>
                  </div>
                </FormField>
                <FormField label="Recebe 13º" hint="desligue p/ quem não tem direito ao 13º: some do painel e da geração (Folha > Lançamentos)">
                  <div style={{ display: "flex", alignItems: "center", gap: 8, minHeight: 38 }}>
                    <Switch checked={form.recebeDecimoTerceiro} onChange={(v) => setForm({ ...form, recebeDecimoTerceiro: v })} label="Recebe 13º" />
                    <span style={{ fontSize: 13, color: "var(--muted)" }}>{form.recebeDecimoTerceiro ? "Sim" : "Não"}</span>
                  </div>
                </FormField>
                <FormField label="Turno — início">
                  <TextField type="time" value={form.shiftStart} onChange={(e) => setForm({ ...form, shiftStart: e.target.value })} />
                </FormField>
                <FormField label="Turno — fim">
                  <TextField type="time" value={form.shiftEnd} onChange={(e) => setForm({ ...form, shiftEnd: e.target.value })} />
                </FormField>
                <FormField label="Início do trabalho" hint="Conta para gorjeta, VT e escala">
                  <TextField type="date" value={form.admissionDate} onChange={(e) => setForm({ ...form, admissionDate: e.target.value })} />
                </FormField>
                <FormField label="Admissão em carteira" hint="Do extrato da contabilidade; conta para a Experiência">
                  <TextField type="date" value={form.admissaoCarteira} onChange={(e) => setForm({ ...form, admissaoCarteira: e.target.value })} />
                </FormField>
                <FormField label="Início do 13º" hint="Só quando a contagem recomeça (ex.: rescisão no papel e a pessoa seguiu trabalhando sem registro). Vazio = conta pelo início do trabalho.">
                  <TextField type="date" value={form.decimoTerceiroInicio} min={form.admissionDate || undefined} aria-label="Início do 13º"
                    onChange={(e) => setForm({ ...form, decimoTerceiroInicio: e.target.value })} />
                </FormField>
                <FormField label="Entra na gorjeta em" hint="Vazio = em teste ou fora da gorjeta. Os dias de teste do sem registro são pagos como salário. Participa, função e pontos ficam em Folha › Apuração de gorjeta › Equipe.">
                  <TextField type="date" value={form.inicioGorjeta} min={form.admissionDate || undefined} aria-label="Entra na gorjeta em"
                    onChange={(e) => setForm({ ...form, inicioGorjeta: e.target.value })} />
                </FormField>
              </FormGrid>
              {pedeVigencia && (
                <div className="stack" style={{ gap: 8, marginTop: 12 }}>
                  <Alert tone="info">
                    Salário, vínculo, cargo, adiantamento, entrada na gorjeta, regime de escala ou turno mudou. Gorjeta, folha e rescisão de meses anteriores continuam com o valor que valia na época; o novo vale a partir da data abaixo.
                  </Alert>
                  <FormGrid cols={2}>
                    <FormField label="Vale a partir de" required hint="aumento retroativo: a data em que passou a valer">
                      <TextField type="date" value={form.vigenteDesde} min={form.admissionDate || undefined} max={umAnoAFrente()}
                        onChange={(e) => setForm({ ...form, vigenteDesde: e.target.value })} aria-label="Vale a partir de" />
                    </FormField>
                    <FormField label={exigeMotivo ? "Motivo (obrigatório para data retroativa)" : "Motivo (opcional)"} required={exigeMotivo}
                      error={exigeMotivo && motivoRetroTocado && !form.motivoAlteracao.trim() ? "Informe o motivo: a data é de um mês anterior." : undefined}>
                      <TextField value={form.motivoAlteracao} onChange={(e) => setForm({ ...form, motivoAlteracao: e.target.value })}
                        placeholder="Ex.: aumento combinado, efetivação" maxLength={300} aria-label="Motivo da alteração" />
                    </FormField>
                  </FormGrid>
                </div>
              )}
            </FormSection>

            <FormSection title="Vale-transporte">
              <FormGrid cols={4}>
                <FormField label="Tipo de VT">
                  <Select value={form.vtType} onChange={(e) => setForm({ ...form, vtType: e.target.value as VtType })} options={toOptions(VT_TYPE_LABELS)} />
                </FormField>
                <FormField label="Periodicidade">
                  <Select value={form.vtPeriodicity} onChange={(e) => setForm({ ...form, vtPeriodicity: e.target.value as VtPeriodicity })} options={toOptions(VT_PERIODICITY_LABELS)} />
                </FormField>
                {isMonthlyPass && (
                  <FormField label="Tarifa mensal" hint="valor fechado — cadastre na tela da Folha">
                    <Select
                      value={form.vtMonthlyFareId}
                      onChange={(e) => setForm({ ...form, vtMonthlyFareId: e.target.value })}
                      options={[
                        { value: "", label: "—" },
                        ...fares.filter((f) => f.basis === "MENSAL").map((f) => ({ value: f.id, label: `${f.name} — ${moneyBr(f.amount)}` }))
                      ]}
                    />
                  </FormField>
                )}
                {isFuelVt && (
                  <FormField label="Valor combinado (por período)" hint="quinzenal ou mensal">
                    <TextField value={form.vtFixedAmount} onChange={(e) => setForm({ ...form, vtFixedAmount: maskMoney(e.target.value) })} placeholder="0,00" inputMode="numeric" />
                  </FormField>
                )}
              </FormGrid>

              {isPublicVt && (
                <div className="stack" style={{ gap: 12, marginTop: 4 }}>
                  <div style={{ fontSize: "0.82em", color: "var(--muted)" }}>
                    Ida e volta podem ser diferentes. Some uma perna para cada condução que ele paga no sentido —
                    ex.: ida com ônibus + metrô, volta só de ônibus. O sistema multiplica pelos dias da escala.
                  </div>
                  <FormGrid cols={2}>
                    {(["IDA", "VOLTA"] as VtDirection[]).map((direction) => {
                      const legs = form.vtLegs.filter((l) => l.direction === direction);
                      return (
                        <div key={direction} className="stack" style={{ gap: 8 }}>
                          <PanelEyebrow>{VT_DIRECTION_LABELS[direction]}</PanelEyebrow>
                          {legs.length === 0 && (
                            <div style={{ fontSize: "0.82em", color: "var(--muted)" }}>Nenhuma condução — o vale deste sentido sai R$ 0,00.</div>
                          )}
                          {legs.map((leg, indexInDirection) => (
                            <div key={`${direction}-${indexInDirection}`} style={{ display: "flex", gap: 8, alignItems: "center" }}>
                              <Select
                                value={leg.fareId}
                                onChange={(e) => setLegFare(direction, indexInDirection, e.target.value)}
                                options={fareOptions}
                              />
                              <IconButton label="Remover condução" icon={<Trash2 size={14} />} onClick={() => removeLeg(direction, indexInDirection)} />
                            </div>
                          ))}
                          <div>
                            <Button variant="secondary" leadingIcon={<Plus size={14} />} onClick={() => addLeg(direction)} disabled={fareOptions.length === 0}>
                              Adicionar condução
                            </Button>
                          </div>
                        </div>
                      );
                    })}
                  </FormGrid>
                  <div style={{ fontSize: "0.85em" }}>
                    Custo de um dia normal: <strong><Money value={normalDayCost} /></strong>
                    {sundayDayCost !== normalDayCost && (
                      <span style={{ color: "var(--muted)" }}> · domingo/feriado: <Money value={sundayDayCost} /></span>
                    )}
                  </div>
                </div>
              )}
            </FormSection>

            <FormSection title="Observações">
              <FormGrid cols={1}>
                <FormField label="Notas">
                  <Textarea rows={2} value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} />
                </FormField>
              </FormGrid>
            </FormSection>

            {form.id && <HistoricoCadastro key={form.id} employeeId={form.id} />}
            {form.id && <FichaRegistro key={`ficha-${form.id}`} employeeId={form.id} />}
            {form.id && <FichasDoFuncionario key={`fichas-${form.id}`} employeeId={form.id} nome={`${form.firstName} ${form.lastName}`.trim()} celular={form.phone || null} />}

            <div className="form-actions">
              <Button variant="secondary" onClick={() => setShowForm(false)}>Cancelar</Button>
              <Button onClick={handleSave} disabled={saving}>{saving ? "Salvando..." : "Salvar"}</Button>
            </div>
          </div>
        </section>
      )}

      {vinculosDe && <VinculosDialog employeeId={vinculosDe.id} nome={fullName(vinculosDe)} onClose={() => setVinculosDe(null)} />}

      {/* Modal de desligamento */}
      {terminating && (
        <div className="modal-backdrop">
          <section className="panel modal-panel">
            <div className="section-heading">
              <div>
                <PanelEyebrow>Desligamento</PanelEyebrow>
                <h2>{fullName(terminating)}</h2>
              </div>
              <Button variant="secondary" onClick={() => setTerminating(null)}>Fechar</Button>
            </div>
            {terminationError && <div style={{ marginBottom: 12 }}><Alert tone="error">{terminationError}</Alert></div>}
            <FormGrid cols={2}>
              <FormField label="Data do desligamento" required>
                <TextField type="date" value={terminationForm.terminationDate} onChange={(e) => setTerminationForm({ ...terminationForm, terminationDate: e.target.value })} />
              </FormField>
              <FormField label="Tipo de desligamento" required>
                <Select
                  value={terminationForm.terminationType}
                  onChange={(e) => setTerminationForm({ ...terminationForm, terminationType: e.target.value })}
                  placeholder="Selecione o tipo"
                  options={TIPOS_DESLIGAMENTO.map((t) => ({ value: t, label: t }))}
                />
              </FormField>
              <div className="ds-form-grid-span-all">
                <FormField label="Observação (opcional)">
                  <Textarea rows={2} value={terminationForm.terminationNote} onChange={(e) => setTerminationForm({ ...terminationForm, terminationNote: e.target.value })} placeholder="Detalhes adicionais, se houver…" />
                </FormField>
              </div>
            </FormGrid>
            <div className="form-actions">
              <Button variant="secondary" onClick={() => setTerminating(null)}>Cancelar</Button>
              <Button onClick={handleTerminate} disabled={terminatingBusy}>{terminatingBusy ? "Registrando..." : "Registrar desligamento"}</Button>
            </div>
          </section>
        </div>
      )}


      {/* Modal de exclusão de funcionário — exige justificativa (auditoria) */}
      {deletingEmp && (
        <div className="modal-backdrop">
          <section className="panel modal-panel">
            <div className="section-heading">
              <div>
                <PanelEyebrow>Excluir funcionário</PanelEyebrow>
                <h2>{fullName(deletingEmp)}</h2>
              </div>
              <Button variant="secondary" onClick={() => setDeletingEmp(null)}>Fechar</Button>
            </div>

            <Alert tone="warning">Isso remove o cadastro da lista e fica registrado na auditoria (quem, quando e por quê). Não é possível excluir sem justificativa. Se o objetivo é só tirar da operação, use "Inativar".</Alert>

            {deleteError && <div style={{ margin: "12px 0 0" }}><Alert tone="error">{deleteError}</Alert></div>}

            <div style={{ marginTop: 12 }}>
              <FormField label="Justificativa da exclusão" required>
                <Textarea rows={2} value={deleteReason} onChange={(e) => setDeleteReason(e.target.value)} placeholder="Ex.: cadastro duplicado, criado por engano…" />
              </FormField>
            </div>

            <div className="form-actions">
              <Button variant="secondary" onClick={() => setDeletingEmp(null)}>Cancelar</Button>
              <Button onClick={confirmDelete} disabled={deleteBusy}>{deleteBusy ? "Excluindo..." : "Excluir funcionário"}</Button>
            </div>
          </section>
        </div>
      )}

      {/* Lista */}
      <section className="panel">
        <div className="section-heading">
          <div>
            <PanelEyebrow>Cadastro de funcionários</PanelEyebrow>
            <h2>Funcionários</h2>
          </div>
          <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
            <IconButton icon={<RefreshCw size={16} />} label="Atualizar" onClick={loadEmployees} />
            {canEdit && <Button variant="secondary" leadingIcon={<FileUp size={14} />} onClick={() => navigate(ROTAS_RH.importarFicha)}>Importar ficha</Button>}
            {canEdit && <Button leadingIcon={<Plus size={14} />} onClick={openNew}>Novo funcionário</Button>}
          </div>
        </div>

        <div style={{ display: "flex", gap: 12, alignItems: "flex-end", flexWrap: "wrap", marginBottom: 12 }}>
          <FormField label="Busca">
            <TextField placeholder="Nome, CPF ou cargo" value={search} onChange={(e) => setSearch(e.target.value)} />
          </FormField>
          <FormField label="Incluir inativos" inline>
            <Switch checked={includeInactive} onChange={setIncludeInactive} />
          </FormField>
        </div>

        {error && <Alert tone="error">{error}</Alert>}
        {loading && <EmptyState title="Carregando funcionários..." />}

        {!loading && employees.length === 0 && (
          <EmptyState
            title="Nenhum funcionário cadastrado."
            action={canEdit ? <Button leadingIcon={<Plus size={14} />} onClick={openNew}>Novo funcionário</Button> : undefined}
          />
        )}

        {!loading && employees.length > 0 && (
          <Table>
            <Table.Head>
              <Table.Row>
                <Table.Th minWidth={180}>Nome</Table.Th>
                <Table.Th>Cargo</Table.Th>
                <Table.Th>Setor</Table.Th>
                <Table.Th>Modalidade</Table.Th>
                <Table.Th>Salário base</Table.Th>
                <Table.Th>VT</Table.Th>
                <Table.Th>Status</Table.Th>
                {canEdit && <Table.Th actions>Ações</Table.Th>}
              </Table.Row>
            </Table.Head>
            <Table.Body>
              {employees.map((e) => {
                const age = calcAge(e.birthDate);
                return (
                  <Table.Row key={e.id} style={!e.isActive ? { opacity: 0.55 } : undefined}>
                    <Table.Td>
                      <strong>{fullName(e)}</strong>
                      {e.displayName && (
                        <span
                          title="Como quero ser chamado — nome que aparece na escala"
                          style={{ marginLeft: 6, fontSize: "0.72em", fontWeight: 600, color: "var(--muted)", border: "1px solid var(--border)", padding: "0 6px", borderRadius: 999, verticalAlign: "middle", whiteSpace: "nowrap" }}
                        >
                          {e.displayName}
                        </span>
                      )}
                      <div style={{ fontSize: "0.82em", color: "var(--muted)" }}>
                        {e.cpf}{age != null ? ` · ${age} anos` : ""}
                      </div>
                    </Table.Td>
                    <Table.Td>{e.position ?? "—"}</Table.Td>
                    <Table.Td>{e.sector ?? "—"}</Table.Td>
                    <Table.Td><StatusBadge tone={e.modality === "CLT" ? "info" : "neutral"}>{MODALITY_LABELS[e.modality]}</StatusBadge></Table.Td>
                    <Table.Td style={{ whiteSpace: "nowrap", fontWeight: 500 }}><Money value={e.baseSalary} /></Table.Td>
                    <Table.Td>{VT_TYPE_LABELS[e.vtType]}</Table.Td>
                    <Table.Td>
                      <StatusBadge tone={e.isActive ? "success" : "danger"}>
                        {e.isActive ? "Ativo" : (e.terminationDate ? "Desligado" : "Inativo")}
                      </StatusBadge>
                    </Table.Td>
                    {canEdit && (
                      <Table.Td actions>
                        <IconButton icon={<Pencil size={16} />} label="Editar" onClick={() => openEdit(e)} />
                        <RowMenu
                          label={`Mais ações — ${fullName(e)}`}
                          items={[
                            ...(e.isActive ? [{ label: "Registrar desligamento", icon: <UserMinus size={15} />, onClick: () => openTerminate(e) }] : []),
                            ...(!e.isActive && e.terminationDate ? [{ label: "Rescisão (passo a passo)", icon: <FileText size={15} />, onClick: () => openRescisao(e) }] : []),
                            ...(hasPermission(user, "payroll", "view") ? [{ label: "Vínculos e registro", icon: <IdCard size={15} />, onClick: () => setVinculosDe(e) }] : []),
                            { label: e.isActive ? "Inativar" : "Reativar", icon: <PowerOff size={15} />, tone: e.isActive ? "danger" as const : "default" as const, onClick: () => handleToggleStatus(e) },
                            { label: "Excluir", icon: <Trash2 size={15} />, tone: "danger" as const, onClick: () => openDelete(e) }
                          ]}
                        />
                      </Table.Td>
                    )}
                  </Table.Row>
                );
              })}
            </Table.Body>
          </Table>
        )}
      </section>
    </div>
  );
}
