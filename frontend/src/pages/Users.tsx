import {
  CheckSquare,
  Copy,
  KeyRound,
  Lock,
  Monitor,
  Plus,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
  ShieldOff,
  Square,
  UserCheck,
  UserX,
} from "lucide-react";
import { ReactNode, useEffect, useMemo, useRef, useState } from "react";
import {
  ApiError,
  AppUser,
  changeOwnPassword,
  getActiveSessions,
  getLoginHistory,
  getMenuPermissions,
  getUsers,
  killUserSession,
  MenuDefinition,
  ModulePermissionMap,
  PermissionAction,
  resetUserPassword,
  saveUser,
  setUserStatus,
  unlockUser,
  updateUserMenuPermissions,
  updateUserPermissions,
  UserRole,
  UserSessionInfo,
  type LoginHistoryEvent,
} from "../api/client";
import { Notice, useNotice } from "../components/Notice";
import { contarPorFiltro, filtrarUsuarios, filtrosVisiveis, type Filtro } from "../components/users/filtroUsuarios";
import { QuadroAcesso } from "../components/users/QuadroAcesso";
import { senhaTemporaria, VALIDADE_DA_SENHA_TEMPORARIA } from "../components/users/situacao";
import { isPasswordValid, PasswordField, passwordPolicyMessage } from "../components/PasswordField";
import { useSession } from "../context/SessionContext";
import {
  Alert,
  Button,
  FormField,
  FormGrid,
  IconButton,
  PanelEyebrow,
  Select,
  StatusBadge,
  TextField
} from "../design-system";
import { normalizeModulePermission } from "../lib/permissions";
import { formatDate } from "../utils/format";

// ─── constants ───────────────────────────────────────────────────────────────

const ALL_ROLES: UserRole[] = ["ADMIN", "GESTAO_COMPLETA", "ESTOQUISTA", "VISUALIZACAO"];

const ROLE_LABELS: Record<UserRole, string> = {
  ADMIN: "Administrador geral",
  GESTAO_COMPLETA: "Gestão completa",
  ESTOQUISTA: "Estoque e compras",
  VISUALIZACAO: "Somente consulta",
};

const ROLE_DESCRIPTIONS: Record<UserRole, string> = {
  ADMIN: "Acesso total ao sistema, incluindo usuários, permissões, financeiro, estoque, CMV, DRE e configurações.",
  GESTAO_COMPLETA: "Acesso amplo para operação e gestão: compras, financeiro, faturamento, estoque, relatórios e dashboards.",
  ESTOQUISTA: "Acesso focado em compras, produtos, contagem de estoque e inventário.",
  VISUALIZACAO: "Pode visualizar as informações permitidas, sem criar, editar, excluir ou aprovar lançamentos.",
};

const ACTION_COLS: Array<{ action: PermissionAction; label: string; short: string }> = [
  { action: "view",    label: "Visualizar",        short: "Ver"   },
  { action: "create",  label: "Criar",              short: "Criar" },
  { action: "edit",    label: "Editar",             short: "Edit." },
  { action: "delete",  label: "Excluir/Cancelar",   short: "Excl." },
  { action: "approve", label: "Aprovar/Fechar",     short: "Apr."  },
  { action: "admin",   label: "Administrar",        short: "Adm."  },
];

type Tab = "dados" | "permissoes" | "sessoes" | "senha";

const INTERVALO_DE_ATUALIZACAO_MS = 30_000;
const JANELA_DE_USO_MS = 5 * 60 * 1000;
const EVENTOS_DE_USO = ["pointerdown", "pointermove", "keydown", "touchstart", "scroll"];

type ConfirmAction = {
  label: string;
  description: string;
  tone: "warning" | "danger";
  onConfirm: () => Promise<void>;
};

// ─── helpers ─────────────────────────────────────────────────────────────────

function initials(name: string) {
  return name.split(/\s+/).slice(0, 2).map((w) => w[0]?.toUpperCase() ?? "").join("");
}

function formatRelative(dateStr: string | null | undefined) {
  if (!dateStr) return "—";
  const diff = Date.now() - new Date(dateStr).getTime();
  const m = Math.floor(diff / 60_000);
  if (m < 1)   return "agora";
  if (m < 60)  return `${m} min atrás`;
  const h = Math.floor(m / 60);
  if (h < 24)  return `${h}h atrás`;
  return `${Math.floor(h / 24)}d atrás`;
}

const LOGIN_EVENT_LABELS: Record<string, { label: string; tone: "ok" | "warn" | "bad" | "info" }> = {
  LOGIN: { label: "Entrou", tone: "ok" },
  LOGOUT: { label: "Saiu", tone: "info" },
  LOGOUT_INACTIVITY: { label: "Desconectado por inatividade", tone: "warn" },
  SESSION_EXPIRED_BY_INACTIVITY: { label: "Sessão expirou por inatividade", tone: "warn" },
  LOGIN_INVALID: { label: "Tentativa com senha errada", tone: "bad" },
  LOGIN_BLOCKED: { label: "Tentativa bloqueada (usuário travado)", tone: "bad" },
  LOGIN_BLOCKED_SESSION_CONFLICT: { label: "Entrada barrada: já havia sessão ativa", tone: "warn" },
  LOGIN_TEMP_PASSWORD_EXPIRED: { label: "Tentativa com senha temporária vencida", tone: "bad" },
  LOGIN_AFTER_INACTIVITY_EXPIRY: { label: "Entrou após sessão inativa expirar", tone: "info" },
  SESSION_FORCE_REPLACED: { label: "Entrou derrubando outra sessão", tone: "warn" }
};

function formatDateTime(dateStr: string) {
  return new Date(dateStr).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" });
}

function simplifyUA(ua: string | null) {
  if (!ua) return "—";
  if (/mobile|android/i.test(ua)) return "Mobile";
  if (/edg/i.test(ua))    return "Edge";
  if (/chrome/i.test(ua)) return "Chrome";
  if (/firefox/i.test(ua)) return "Firefox";
  if (/safari/i.test(ua)) return "Safari";
  return "Navegador";
}

// ─── sub-views ───────────────────────────────────────────────────────────────

function TabBar({ tabs, active, onSelect }: {
  tabs: Array<{ id: Tab; label: string; icon?: ReactNode }>;
  active: Tab;
  onSelect: (tab: Tab) => void;
}) {
  return (
    <div className="users-tab-bar" role="tablist">
      {tabs.map((t) => (
        <button
          key={t.id}
          role="tab"
          type="button"
          aria-selected={active === t.id}
          className={`users-tab-btn${active === t.id ? " is-active" : ""}`}
          onClick={() => onSelect(t.id)}
        >
          {t.icon}
          {t.label}
        </button>
      ))}
    </div>
  );
}

function PermRow({ label, checked, disabled, isCustom, isRoleDefault, onChange }: {
  label: string;
  checked: boolean;
  disabled: boolean;
  isCustom: boolean;
  isRoleDefault: boolean;
  onChange: (v: boolean) => void;
}) {
  return (
    <td
      className={`perm-cell${isCustom ? " perm-cell-custom" : ""}${isRoleDefault && !isCustom ? " perm-cell-inherited" : ""}`}
      title={isCustom ? "Permissão personalizada" : isRoleDefault ? "Herdada do perfil" : ""}
    >
      <button
        type="button"
        className="perm-toggle"
        aria-label={`${label}: ${checked ? "concedida" : "negada"}`}
        disabled={disabled}
        onClick={() => onChange(!checked)}
      >
        {checked
          ? <CheckSquare size={15} className={isCustom ? "perm-icon-custom" : "perm-icon-default"} />
          : <Square size={15} className="perm-icon-none" />
        }
      </button>
    </td>
  );
}

// ─── main component ──────────────────────────────────────────────────────────

export function Users() {
  const { user: sessionUser, hasPermission } = useSession();
  const canAdminUsers = hasPermission("users", "admin");
  const isAdmin = sessionUser?.role === "ADMIN";

  const [users, setUsers]           = useState<AppUser[]>([]);
  const [menus, setMenus]           = useState<MenuDefinition[]>([]);
  const [roleDefaults, setRoleDefaults] = useState<Partial<Record<UserRole, ModulePermissionMap>>>({});
  const [selectedId, setSelectedId] = useState<string>("");
  const [showNewForm, setShowNewForm] = useState(false);
  const [activeTab, setActiveTab]   = useState<Tab>("dados");
  const [sessions, setSessions]     = useState<UserSessionInfo[]>([]);
  const [sessionsReady, setSessionsReady] = useState(false);
  const [sessionsLoading, setSessionsLoading] = useState(false);
  const [history, setHistory] = useState<LoginHistoryEvent[] | null>(null);
  const [historyError, setHistoryError] = useState(false);
  const [confirmAction, setConfirmAction] = useState<ConfirmAction | null>(null);
  const [confirmLoading, setConfirmLoading] = useState(false);
  const { notice, setNotice } = useNotice(7000);

  // ── forms
  const [newForm, setNewForm] = useState({
    name: "", email: "", password: "", confirmPassword: "", role: "VISUALIZACAO" as UserRole,
  });
  // Último retrato do servidor usado no formulário, para saber o que foi editado à mão.
  const baseRef = useRef<AppUser | null>(null);
  const [editor, setEditor] = useState({
    id: "", name: "", email: "", role: "VISUALIZACAO" as UserRole, isActive: true, mustChangePassword: false,
  });
  const [pwdForm, setPwdForm] = useState({ password: "", mustChangePassword: true });
  const [lastTemp, setLastTemp] = useState<string | null>(null);
  const [ownPwd, setOwnPwd] = useState({ currentPassword: "", newPassword: "", confirmPassword: "" });
  const [copyFromId, setCopyFromId] = useState<string | null>(null);
  const newFormRef = useRef<HTMLElement>(null);
  const confirmRef = useRef<HTMLDivElement>(null);
  const [filtro, setFiltro] = useState<Filtro>("ativos");
  const [busca, setBusca] = useState("");
  const [senhaGerada, setSenhaGerada] = useState<{ userId: string; senha: string; incerta?: boolean } | null>(null);
  const [atualizadoEm, setAtualizadoEm] = useState<Date | null>(null);
  const [falhouAtualizar, setFalhouAtualizar] = useState(false);

  // ── derived
  const selectedUser = users.find((u) => u.id === selectedId) ?? null;
  const isSelf = sessionUser?.id === selectedId;
  const canManage = canAdminUsers && (isAdmin || !isSelf);
  const userSessions = sessions.filter((s) => s.userId === selectedId);
  const copyFrom = users.find((u) => u.id === copyFromId) ?? null;
  const canActOnSelected = canAdminUsers && (isAdmin || selectedUser?.role !== "ADMIN");
  const contagem = contarPorFiltro(users);
  const listados = filtrarUsuarios(users, filtro, busca);
  const adminsAtivos = users.filter((u) => u.role === "ADMIN" && u.isActive);
  // Quem ainda está com senha temporária não conta: ela pode vencer antes de a pessoa entrar.
  const adminsProntos = adminsAtivos.filter((u) => !u.temporaryPasswordExpiresAt);

  const groupedMenus = useMemo(() =>
    menus.reduce<Array<{ group: string; rows: MenuDefinition[] }>>((acc, m) => {
      const g = acc.find((x) => x.group === m.group);
      if (g) g.rows.push(m); else acc.push({ group: m.group, rows: [m] });
      return acc;
    }, []),
  [menus]);

  // ── data loading
  // Resposta em segundo plano pedida antes de um load() traz dados velhos e é descartada.
  const cargaRef = useRef(0);
  const consultandoRef = useRef(false);
  const carregouTudoRef = useRef(false);

  async function load() {
    const carga = ++cargaRef.current;
    try {
      // Os modelos de permissão só são liberados a quem administra usuários.
      const [userRows, config] = await Promise.all([getUsers(), canAdminUsers ? getMenuPermissions() : null]);
      if (carga !== cargaRef.current) return;
      setUsers(userRows);
      if (config) {
        setMenus(config.menus);
        setRoleDefaults(config.roleModulePermissions as Record<UserRole, ModulePermissionMap>);
      }
      setSelectedId((curr) => userRows.some((u) => u.id === curr)
        ? curr
        : filtrarUsuarios(userRows, "ativos", "")[0]?.user.id ?? userRows[0]?.id ?? "");
      setAtualizadoEm(new Date());
      setFalhouAtualizar(false);
      carregouTudoRef.current = true;
    } catch (error) {
      // Falha de um pedido já superado não diz nada sobre o que está na tela.
      if (carga !== cargaRef.current) return;
      setFalhouAtualizar(true);
      const motivo = error instanceof Error ? error.message : "erro ao carregar dados";
      setNotice({ tone: "error", message: `A tela não pôde ser atualizada (${motivo}). Atualize a lista antes de repetir uma ação.` });
    }
  }

  async function loadSessions() {
    if (!isAdmin) return;
    setSessionsLoading(true);
    try {
      setSessions(await getActiveSessions());
      setSessionsReady(true);
    } catch (error) {
      setNotice({ tone: "error", message: error instanceof Error ? error.message : "Erro ao carregar sessões." });
    } finally {
      setSessionsLoading(false);
    }
  }

  // Atualização em segundo plano: não mexe na seleção nem no que está sendo editado.
  async function atualizar() {
    // Uma consulta por vez: servidor lento não acumula pedidos.
    if (consultandoRef.current) return;
    consultandoRef.current = true;
    const carga = cargaRef.current;
    const vencida = () => carga !== cargaRef.current;
    try {
      // Sem uma carga completa faltam menus e modelos: refaz tudo.
      if (!carregouTudoRef.current) {
        await load();
        return;
      }
      const userRows = await getUsers();
      if (vencida()) return;
      setUsers(userRows);
      if (isAdmin && sessionsReady) {
        const sessionRows = await getActiveSessions();
        if (vencida()) return;
        setSessions(sessionRows);
      }
      setAtualizadoEm(new Date());
      setFalhouAtualizar(false);
    } catch {
      if (!vencida()) setFalhouAtualizar(true);
    } finally {
      consultandoRef.current = false;
    }
  }

  useEffect(() => { load(); }, []);

  // Cada consulta renova a sessão no servidor: tela parada não pode manter ninguém conectado.
  const ultimoUsoRef = useRef(Date.now());
  useEffect(() => {
    const marcar = () => { ultimoUsoRef.current = Date.now(); };
    EVENTOS_DE_USO.forEach((evento) => window.addEventListener(evento, marcar, true));
    return () => EVENTOS_DE_USO.forEach((evento) => window.removeEventListener(evento, marcar, true));
  }, []);

  useEffect(() => {
    const rodar = () => {
      const emUso = Date.now() - ultimoUsoRef.current < JANELA_DE_USO_MS;
      if (emUso && document.visibilityState !== "hidden") atualizar();
    };
    // Voltar à janela é uso: atualiza na hora, mesmo depois de muito tempo fora.
    const aoVoltar = () => {
      ultimoUsoRef.current = Date.now();
      rodar();
    };
    const timer = setInterval(rodar, INTERVALO_DE_ATUALIZACAO_MS);
    window.addEventListener("focus", aoVoltar);
    return () => {
      clearInterval(timer);
      window.removeEventListener("focus", aoVoltar);
    };
  }, [isAdmin, sessionsReady]);

  // A confirmação fica no topo; no celular o botão que a abriu pode estar bem abaixo.
  useEffect(() => {
    if (confirmAction) confirmRef.current?.scrollIntoView?.({ behavior: "smooth", block: "nearest" });
  }, [confirmAction]);

  // No celular o formulário abre fora da área visível.
  useEffect(() => {
    if (showNewForm && copyFromId) newFormRef.current?.scrollIntoView?.({ behavior: "smooth", block: "start" });
  }, [showNewForm, copyFromId]);

  // Histórico de acessos do usuário selecionado (só na aba Sessões, só para admin).
  useEffect(() => {
    if (activeTab !== "sessoes" || !isAdmin || !selectedId) return;
    let ativo = true;
    setHistory(null);
    setHistoryError(false);
    getLoginHistory(selectedId)
      .then((rows) => { if (ativo) setHistory(rows); })
      .catch(() => { if (ativo) setHistoryError(true); });
    return () => { ativo = false; };
  }, [activeTab, isAdmin, selectedId]);

  useEffect(() => {
    if (!selectedUser) return;
    setEditor({
      id: selectedUser.id,
      name: selectedUser.name,
      email: selectedUser.email,
      role: selectedUser.role,
      isActive: Boolean(selectedUser.isActive),
      mustChangePassword: Boolean(selectedUser.mustChangePassword),
    });
    baseRef.current = selectedUser;
    setPwdForm({ password: "", mustChangePassword: true });
    setLastTemp(null);
    setConfirmAction(null);
    // O segundo item cobre o usuário que só chega à lista depois de já selecionado.
  }, [selectedId, selectedUser?.id]);

  // Ação do quadro (ou de outro admin) muda a conta: o formulário aberto não pode desfazê-la ao salvar.
  const ativoNoServidor = Boolean(selectedUser?.isActive);
  const trocaNoServidor = Boolean(selectedUser?.mustChangePassword);
  useEffect(() => {
    if (!selectedUser) return;
    const base = baseRef.current;
    baseRef.current = selectedUser;
    // Nome, e-mail e modelo só acompanham o servidor se não estiverem sendo editados.
    const seguir = <T,>(atual: T, antes: T | undefined, agora: T) => (atual === antes ? agora : atual);
    setEditor((atual) => atual.id === selectedUser.id
      ? {
          ...atual,
          name: seguir(atual.name, base?.name, selectedUser.name),
          email: seguir(atual.email, base?.email, selectedUser.email),
          role: seguir(atual.role, base?.role, selectedUser.role),
          // Caixa marcada à mão só é refeita se esse mesmo dado mudou no servidor.
          isActive: Boolean(base?.isActive) === ativoNoServidor ? atual.isActive : ativoNoServidor,
          mustChangePassword: Boolean(base?.mustChangePassword) === trocaNoServidor ? atual.mustChangePassword : trocaNoServidor,
        }
      : atual);
  }, [selectedUser?.name, selectedUser?.email, selectedUser?.role, ativoNoServidor, trocaNoServidor]);

  // A confirmação aplica a senha que estava no campo ao abrir: se o campo mudar, ela deixa de valer.
  // Durante a execução o campo é limpo pela própria ação, e a faixa deve continuar visível.
  useEffect(() => { if (!confirmLoading) setConfirmAction(null); }, [pwdForm.password, pwdForm.mustChangePassword]);

  // ── tab navigation
  function handleTabSelect(tab: Tab) {
    setActiveTab(tab);
    setConfirmAction(null);
    if (tab === "sessoes" && !sessionsReady) loadSessions();
  }

  function pickUser(id: string) {
    // Trocar de pessoa no meio de uma ação perderia a senha que está sendo gerada.
    if (confirmLoading) return;
    if (id !== selectedId) setSenhaGerada(null);
    setSelectedId(id);
    setShowNewForm(false);
    setActiveTab("dados");
    setConfirmAction(null);
  }

  // ── actions
  function openNewForm(source: AppUser | null) {
    if (confirmLoading) return;
    setCopyFromId(source?.id ?? null);
    setSenhaGerada(null);
    setNewForm({ name: "", email: "", password: "", confirmPassword: "", role: source?.role ?? "VISUALIZACAO" });
    setShowNewForm(true);
    if (!source) setSelectedId("");
    setConfirmAction(null);
  }

  async function unlockSelected(target: AppUser) {
    try {
      await unlockUser(target.id);
      setNotice({ tone: "success", message: `${target.name} desbloqueado. A senha continua a mesma.` });
      await load();
    } catch (error) {
      setNotice({ tone: "error", message: error instanceof Error ? error.message : "Erro ao desbloquear." });
    }
  }

  async function submitNewUser() {
    if (!canAdminUsers) { setNotice({ tone: "error", message: "Sem permissão para criar usuários." }); return; }
    if (!newForm.name || !newForm.email || !newForm.password) {
      setNotice({ tone: "error", message: "Preencha nome, e-mail e senha." }); return;
    }
    if (!isPasswordValid(newForm.password)) {
      setNotice({ tone: "error", message: "Senha deve ter mínimo 8 caracteres, 1 letra e 1 número." }); return;
    }
    if (newForm.password !== newForm.confirmPassword) {
      setNotice({ tone: "error", message: "As senhas não conferem." }); return;
    }
    try {
      const created = await saveUser({
        name: newForm.name, email: newForm.email, password: newForm.password, role: newForm.role,
        ...(copyFrom ? { copyFromUserId: copyFrom.id } : {}),
      });
      setNotice({
        tone: "success",
        message: copyFrom
          ? `Usuário ${newForm.name} criado com o mesmo acesso de ${copyFrom.name}. A troca de senha será exigida no primeiro acesso.`
          : `Usuário ${newForm.name} criado com sucesso.`,
      });
      setNewForm({ name: "", email: "", password: "", confirmPassword: "", role: "VISUALIZACAO" });
      setShowNewForm(false);
      await load();
      setSelectedId(created.id);
      setActiveTab("dados");
    } catch (error) {
      setNotice({ tone: "error", message: error instanceof Error ? error.message : "Erro ao criar usuário." });
    }
  }

  async function saveEditor() {
    if (!selectedUser || !canAdminUsers) { setNotice({ tone: "error", message: "Sem permissão." }); return; }
    if (editor.id !== selectedUser.id) { setNotice({ tone: "error", message: "O formulário não é deste usuário. Selecione-o de novo na lista." }); return; }
    if (!editor.name || !editor.email) { setNotice({ tone: "error", message: "Nome e e-mail são obrigatórios." }); return; }
    // O servidor grava assim; o formulário precisa ficar igual para continuar acompanhando mudanças.
    const dados = { ...editor, name: editor.name.trim(), email: editor.email.trim().toLowerCase() };
    setEditor(dados);
    try {
      await updateUserPermissions(selectedUser.id, dados);
      setNotice({ tone: "success", message: `Cadastro de ${dados.name} atualizado.` });
      await load();
    } catch (error) {
      setNotice({ tone: "error", message: error instanceof Error ? error.message : "Erro ao salvar." });
    }
  }

  function confirmToggle() {
    if (!selectedUser) return;
    const deactivating = selectedUser.isActive;
    setConfirmAction({
      tone: deactivating ? "danger" : "warning",
      label: deactivating ? `Inativar ${selectedUser.name}` : `Reativar ${selectedUser.name}`,
      description: deactivating
        ? "O acesso ao sistema será bloqueado imediatamente."
        : "O usuário voltará a ter acesso conforme as permissões configuradas.",
      onConfirm: async () => {
        await setUserStatus(selectedUser.id, !selectedUser.isActive);
        setNotice({ tone: "success", message: deactivating ? `${selectedUser.name} inativado.` : `${selectedUser.name} reativado.` });
        await load();
      },
    });
  }

  function confirmResetPassword() {
    if (!selectedUser) return;
    if (!pwdForm.password) { setNotice({ tone: "error", message: "Informe a nova senha." }); return; }
    if (!isPasswordValid(pwdForm.password)) { setNotice({ tone: "error", message: "Senha fraca. Mínimo 8 caracteres, 1 letra e 1 número." }); return; }
    setConfirmAction({
      tone: "warning",
      label: `Redefinir senha de ${selectedUser.name}`,
      description: `A sessão ativa de ${selectedUser.name} será encerrada.${pwdForm.mustChangePassword ? " Será exigida troca de senha no próximo login." : ""}`,
      onConfirm: async () => {
        await resetUserPassword(selectedUser.id, pwdForm);
        setPwdForm({ password: "", mustChangePassword: true });
        setLastTemp(null);
        setSenhaGerada(null);
        setNotice({ tone: "success", message: `Senha de ${selectedUser.name} redefinida com sucesso.` });
        await load();
      },
    });
  }

  function confirmKillSession(userId: string, userName: string) {
    setConfirmAction({
      tone: "warning",
      label: `Encerrar sessão de ${userName}`,
      description: "O usuário será desconectado imediatamente.",
      onConfirm: async () => {
        await killUserSession(userId);
        setNotice({ tone: "success", message: `Sessão de ${userName} encerrada.` });
        await Promise.all([load(), loadSessions()]);
      },
    });
  }

  function confirmTemporaryPassword(target: AppUser) {
    setConfirmAction({
      tone: "warning",
      label: `Gerar senha temporária para ${target.name}`,
      description: `A senha atual deixa de valer, a sessão aberta é encerrada e a troca será exigida na entrada. A senha temporária vale por ${VALIDADE_DA_SENHA_TEMPORARIA}.`,
      onConfirm: async () => {
        const senha = senhaTemporaria();
        try {
          await resetUserPassword(target.id, { password: senha, mustChangePassword: true });
        } catch (error) {
          // Recusa clara (4xx) não troca nada; qualquer outra falha pode ter trocado.
          const recusada = error instanceof ApiError && error.status >= 400 && error.status < 500;
          if (!recusada) {
            setSenhaGerada({ userId: target.id, senha, incerta: true });
            setEditor((atual) => atual.id === target.id ? { ...atual, mustChangePassword: true } : atual);
            await load();
          }
          throw error;
        }
        setSenhaGerada({ userId: target.id, senha });
        setEditor((atual) => atual.id === target.id ? { ...atual, mustChangePassword: true } : atual);
        await load();
      },
    });
  }

  function confirmRestoreDefaults() {
    if (!selectedUser) return;
    setConfirmAction({
      tone: "warning",
      label: "Restaurar modelo padrão",
      description: `Isso vai remover alterações individuais e voltar às permissões do modelo "${ROLE_LABELS[selectedUser.role]}" para ${selectedUser.name}.`,
      onConfirm: async () => {
        const defaults = roleDefaults[selectedUser.role];
        if (!defaults) throw new Error("Modelo padrão não encontrado.");
        await updateUserMenuPermissions(selectedUser.id, defaults);
        setNotice({ tone: "success", message: "Permissões restauradas ao modelo padrão." });
        await load();
      },
    });
  }

  async function executeConfirm() {
    if (!confirmAction) return;
    setConfirmLoading(true);
    try {
      await confirmAction.onConfirm();
      // Outra confirmação pode ter sido aberta enquanto esta rodava.
      setConfirmAction((atual) => atual === confirmAction ? null : atual);
    } catch (error) {
      setNotice({ tone: "error", message: error instanceof Error ? error.message : "Erro ao executar ação." });
    } finally {
      setConfirmLoading(false);
    }
  }

  async function savePermission(menuId: string, action: PermissionAction, checked: boolean) {
    if (!selectedUser || !canManage || selectedUser.role === "ADMIN") return;
    const next = Object.fromEntries(
      Object.entries(selectedUser.modulePermissions ?? {}).map(([id, p]) => [id, normalizeModulePermission(p)])
    ) as ModulePermissionMap;
    const current = normalizeModulePermission(next[menuId]);
    next[menuId] = normalizeModulePermission({ ...current, [action]: checked });
    try {
      await updateUserMenuPermissions(selectedUser.id, next);
      await load();
    } catch (error) {
      setNotice({ tone: "error", message: error instanceof Error ? error.message : "Erro ao atualizar permissão." });
    }
  }

  async function doChangeOwnPassword() {
    if (!ownPwd.currentPassword || !ownPwd.newPassword) {
      setNotice({ tone: "error", message: "Informe a senha atual e a nova senha." }); return;
    }
    if (!isPasswordValid(ownPwd.newPassword)) {
      setNotice({ tone: "error", message: "A nova senha deve ter mínimo 8 caracteres, 1 letra e 1 número." }); return;
    }
    if (ownPwd.newPassword !== ownPwd.confirmPassword) {
      setNotice({ tone: "error", message: "As senhas não conferem." }); return;
    }
    try {
      await changeOwnPassword({ currentPassword: ownPwd.currentPassword, newPassword: ownPwd.newPassword });
      setOwnPwd({ currentPassword: "", newPassword: "", confirmPassword: "" });
      setNotice({ tone: "success", message: "Senha alterada com sucesso." });
    } catch (error) {
      setNotice({ tone: "error", message: error instanceof Error ? error.message : "Erro ao alterar senha." });
    }
  }

  // ── computed tabs for selected user
  const tabs: Array<{ id: Tab; label: string; icon?: ReactNode }> = [
    { id: "dados",      label: "Dados",       icon: null },
    ...(canAdminUsers ? [{ id: "permissoes" as Tab, label: "Permissões", icon: null }] : []),
    ...(isAdmin ? [{ id: "sessoes" as Tab, label: "Sessões", icon: null }] : []),
    { id: "senha",      label: "Senha",       icon: null },
  ];

  // ─────────────────────────────────────────────────────────────────────────
  return (
    <div className="stack">
      <Notice notice={notice} />

      {/* ── Confirmation banner ── */}
      {confirmAction && (
        <div className={`confirm-banner tone-${confirmAction.tone}`} ref={confirmRef}>
          <div className="confirm-banner-body">
            <ShieldAlert size={18} className="confirm-banner-icon" />
            <div>
              <strong>{confirmAction.label}</strong>
              {confirmAction.description && <p className="confirm-banner-desc">{confirmAction.description}</p>}
            </div>
          </div>
          <div className="confirm-banner-actions">
            <button
              type="button"
              className="secondary-button"
              disabled={confirmLoading}
              onClick={() => setConfirmAction(null)}
            >
              Cancelar
            </button>
            <button
              type="button"
              className={`primary-button${confirmAction.tone === "danger" ? " btn-danger" : ""}`}
              disabled={confirmLoading}
              onClick={executeConfirm}
            >
              {confirmLoading ? "Aguarde…" : "Confirmar"}
            </button>
          </div>
        </div>
      )}

      {isAdmin && canAdminUsers && adminsProntos.length === 1 && adminsAtivos.length === 1 && (
        <div className="alert warning users-single-admin">
          <span>Só há um Administrador geral ativo. Se ele ficar bloqueado, ninguém desbloqueia antes do prazo.</span>
          <button type="button" className="secondary-button" onClick={() => openNewForm(adminsAtivos[0])}>Criar o segundo</button>
        </div>
      )}

      {isAdmin && canAdminUsers && adminsProntos.length === 1 && adminsAtivos.length > 1 && (
        <div className="alert warning users-single-admin">
          <span>O outro Administrador geral ainda não definiu a própria senha e, até lá, não conta como segundo. Se a senha temporária vencer, gere uma nova.</span>
        </div>
      )}

      {/* ── Two-column layout ── */}
      <div className="users-shell">

        {/* ── LEFT: user list ── */}
        <aside className="users-sidebar panel">
          <div className="users-sidebar-header">
            <h2 className="users-page-heading">Usuários</h2>
            <div className="users-sidebar-btns">
              <IconButton icon={<RefreshCw size={16} />} label="Atualizar lista" size="sm" onClick={load} />
              {canAdminUsers && (
                <IconButton icon={<Plus size={16} />} label="Novo usuário" size="sm" onClick={() => openNewForm(null)} />
              )}
            </div>
          </div>

          <div className="users-find">
            <input
              type="search"
              aria-label="Buscar usuário"
              placeholder="Buscar por nome ou login"
              value={busca}
              onChange={(e) => setBusca(e.target.value)}
            />
            <div className="users-filters" role="group" aria-label="Filtrar por situação">
              {filtrosVisiveis(canAdminUsers).map((f) => (
                <button
                  key={f.id}
                  type="button"
                  className={`users-filter is-${f.id}${!busca && filtro === f.id ? " is-active" : ""}${contagem[f.id] ? "" : " is-empty"}`}
                  aria-pressed={!busca && filtro === f.id}
                  onClick={() => { setFiltro(f.id); setBusca(""); }}
                >
                  {f.rotulo} <strong>{contagem[f.id]}</strong>
                </button>
              ))}
            </div>
            <small className={`users-updated${falhouAtualizar ? " is-stale" : ""}`}>
              {falhouAtualizar ? "Sem atualizar desde " : "Atualizado às "}
              {atualizadoEm ? atualizadoEm.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" }) : "—"}
            </small>
          </div>

          <div className="user-list" role="list" aria-label="Lista de usuários">
            {showNewForm && (
              <div className="user-list-item is-new is-selected" aria-current="true">
                <div className="user-avatar role-new"><Plus size={14} /></div>
                <div className="user-list-info">
                  <div className="user-list-name">Novo usuário</div>
                </div>
              </div>
            )}

            {listados.length === 0 && users.length > 0 && <div className="users-list-empty">Ninguém nesta situação.</div>}

            {listados.map(({ user: u, situacao }) => {
              const active = !showNewForm && selectedId === u.id;
              return (
                <div key={u.id} role="listitem" className="user-list-row">
                  <button
                    type="button"
                    className={`user-list-item${active ? " is-selected" : ""}${!u.isActive ? " is-inactive" : ""}`}
                    onClick={() => pickUser(u.id)}
                  >
                    <div className={`user-avatar role-${u.role.toLowerCase().replace(/_/g, "-")}`}>
                      {initials(u.name)}
                    </div>
                    <div className="user-list-info">
                      <div className="user-list-name">
                        {u.name}
                        {u.id === sessionUser?.id && <span className="self-tag">Você</span>}
                      </div>
                      <div className="user-list-meta">
                        <span>{ROLE_LABELS[u.role]}</span>
                      </div>
                      <div className="user-list-login">
                        <span className={`access-badge is-${situacao.kind}`}>
                          {!canAdminUsers && situacao.kind === "liberado" ? "Ativo" : situacao.rotulo}
                        </span>
                        {situacao.alerta && <span className="access-badge is-nao-entrou">Tentativa recente</span>}
                        <span>{u.lastLoginAt ? formatRelative(u.lastLoginAt) : "Nunca conectou"}</span>
                      </div>
                    </div>
                  </button>
                </div>
              );
            })}
          </div>
        </aside>

        {/* ── RIGHT: detail panel ── */}
        <div className="users-detail">

          {/* ── New user form ── */}
          {showNewForm && (
            <section className="panel" ref={newFormRef}>
              <div className="section-heading">
                <div><PanelEyebrow>Segurança</PanelEyebrow><h2>{copyFrom ? "Duplicar usuário" : "Novo usuário"}</h2></div>
                <IconButton icon={<span aria-hidden>✕</span>} label="Cancelar" onClick={() => setShowNewForm(false)} />
              </div>
              {copyFrom && (
                <div className="alert success" style={{ marginBottom: 12 }}>
                  Mesmo modelo de acesso e mesmas permissões de {copyFrom.name}. Senha, sessões e histórico não são copiados. A senha inicial vale por {VALIDADE_DA_SENHA_TEMPORARIA}.
                </div>
              )}
              <FormGrid cols={2}>
                <FormField label="Nome" required>
                  <TextField value={newForm.name} autoComplete="off" onChange={(e) => setNewForm({ ...newForm, name: e.target.value })} />
                </FormField>
                <FormField label="E-mail" required>
                  <TextField type="email" value={newForm.email} autoComplete="off" onChange={(e) => setNewForm({ ...newForm, email: e.target.value })} />
                </FormField>
                <div className="ds-form-grid-span-all">
                  <FormField label="Modelo de acesso" hint={ROLE_DESCRIPTIONS[newForm.role]}>
                    <Select
                      disabled={Boolean(copyFrom)}
                      value={newForm.role}
                      onChange={(e) => setNewForm({ ...newForm, role: e.target.value as UserRole })}
                      options={ALL_ROLES.filter((r) => r !== "ADMIN" || isAdmin).map((r) => ({ value: r, label: ROLE_LABELS[r] }))}
                    />
                  </FormField>
                </div>
                <PasswordField label="Senha inicial" value={newForm.password} onChange={(v) => setNewForm({ ...newForm, password: v })} />
                <PasswordField label="Confirmar senha" value={newForm.confirmPassword} onChange={(v) => setNewForm({ ...newForm, confirmPassword: v })} />
              </FormGrid>
              <div className={`password-hint ${isPasswordValid(newForm.password) ? "ok" : "error"}`}>
                {passwordPolicyMessage(newForm.password)}
              </div>
              {newForm.confirmPassword && (
                <div className={`password-hint ${newForm.password === newForm.confirmPassword ? "ok" : "error"}`}>
                  {newForm.password === newForm.confirmPassword ? "Senhas iguais." : "Senhas diferentes."}
                </div>
              )}
              <div style={{ display: "flex", gap: 12, marginTop: 8 }}>
                <button type="button" className="secondary-button" onClick={() => setShowNewForm(false)}>Cancelar</button>
                <button type="button" className="primary-button" onClick={submitNewUser}>Criar usuário</button>
              </div>
            </section>
          )}

          {/* ── Selected user detail ── */}
          {!showNewForm && selectedUser && (
            <>
              {/* User header card */}
              <div className="user-header-card panel">
                <div className={`user-header-avatar role-${selectedUser.role.toLowerCase().replace(/_/g, "-")}`}>
                  {initials(selectedUser.name)}
                </div>
                <div className="user-header-info">
                  <div className="user-header-name">
                    {selectedUser.name}
                    {isSelf && <span className="self-tag">Você</span>}
                    <span className={`status-badge${selectedUser.isActive ? " active" : " inactive"}`}>
                      {selectedUser.isActive ? "Ativo" : "Inativo"}
                    </span>
                    {selectedUser.mustChangePassword && (
                      <span className="status-badge warning"><Lock size={10} /> Troca obrigatória</span>
                    )}
                  </div>
                  <div className="user-header-meta">
                    {selectedUser.email}
                    <span className="separator">·</span>
                    <span className={`role-badge role-${selectedUser.role.toLowerCase().replace(/_/g, "-")}`}>
                      {ROLE_LABELS[selectedUser.role]}
                    </span>
                  </div>
                  <div className="user-header-login">
                    Último login: {selectedUser.lastLoginAt ? formatDateTime(selectedUser.lastLoginAt) : "nunca"}
                    {selectedUser.lastLoginAt && <span className="separator">·</span>}
                    {selectedUser.lastLoginAt && <span>{formatRelative(selectedUser.lastLoginAt)}</span>}
                  </div>
                </div>
                {canActOnSelected && (
                  <button type="button" className="secondary-button users-copy-btn" onClick={() => openNewForm(selectedUser)}>
                    <Copy size={15} /> Duplicar usuário
                  </button>
                )}
              </div>

              {canAdminUsers && <QuadroAcesso
                key={selectedUser.id}
                user={selectedUser}
                senhaGerada={senhaGerada?.userId === selectedUser.id ? senhaGerada.senha : null}
                senhaIncerta={senhaGerada?.incerta}
                onUnlock={canActOnSelected ? () => unlockSelected(selectedUser) : undefined}
                onDisconnect={isAdmin && !isSelf ? () => confirmKillSession(selectedUser.id, selectedUser.name) : undefined}
                onTemporaryPassword={canActOnSelected && canManage && !isSelf ? () => confirmTemporaryPassword(selectedUser) : undefined}
                onReactivate={canActOnSelected && canManage ? confirmToggle : undefined}
              />}

              {/* Tabs */}
              <TabBar tabs={tabs} active={activeTab} onSelect={handleTabSelect} />

              {/* ── TAB: Dados ── */}
              {activeTab === "dados" && (
                <section className="panel">
                  {/* Seção 1: Dados básicos */}
                  <p className="form-section-label">Dados básicos</p>
                  <div className="form-grid users-data-grid">
                    <label>
                      Nome
                      <input value={editor.name} disabled={!canAdminUsers} autoComplete="off"
                        onChange={(e) => setEditor({ ...editor, name: e.target.value })} />
                    </label>
                    <label>
                      E-mail
                      <input type="email" value={editor.email} disabled={!canAdminUsers} autoComplete="off"
                        onChange={(e) => setEditor({ ...editor, email: e.target.value })} />
                    </label>
                    <div className="users-role-field">
                      <label>
                        Modelo de acesso
                        <select value={editor.role} disabled={!canManage}
                          onChange={(e) => setEditor({ ...editor, role: e.target.value as UserRole })}>
                          {/* Quem não é Admin Geral não atribui o papel, mas precisa vê-lo em quem já o tem. */}
                          {ALL_ROLES.filter((r) => r !== "ADMIN" || isAdmin || selectedUser?.role === "ADMIN").map((r) => (
                            <option key={r} value={r}>{ROLE_LABELS[r]}</option>
                          ))}
                        </select>
                      </label>
                      <p className="role-desc-hint">{ROLE_DESCRIPTIONS[editor.role]}</p>
                    </div>
                  </div>

                  {/* Seção 2: Controle de acesso */}
                  <p className="form-section-label" style={{ marginTop: 16 }}>Controle de acesso</p>
                  <div className="users-access-section">
                    <label className="users-access-row">
                      <input type="checkbox" checked={editor.isActive} disabled={!canManage}
                        onChange={(e) => setEditor({ ...editor, isActive: e.target.checked })} />
                      <span className="users-access-label">
                        <strong>Usuário ativo</strong>
                        <small>Permite acesso ao sistema com as permissões configuradas</small>
                      </span>
                    </label>
                    <label className="users-access-row">
                      <input type="checkbox" checked={editor.mustChangePassword} disabled={!canAdminUsers}
                        onChange={(e) => setEditor({ ...editor, mustChangePassword: e.target.checked })} />
                      <span className="users-access-label">
                        <strong>Exigir troca de senha no próximo login</strong>
                        <small>O usuário será obrigado a definir uma nova senha ao entrar</small>
                      </span>
                    </label>
                  </div>

                  {/* Seção 3: Ações */}
                  {canAdminUsers && (
                    <div className="users-action-row">
                      <button type="button" className="primary-button" onClick={saveEditor}>
                        Salvar dados
                      </button>
                      {canManage && (
                        <button
                          type="button"
                          className={`secondary-button${selectedUser.isActive ? " btn-danger-outline" : ""}`}
                          onClick={confirmToggle}
                        >
                          {selectedUser.isActive
                            ? <><UserX size={15} /> Inativar</>
                            : <><UserCheck size={15} /> Reativar</>
                          }
                        </button>
                      )}
                    </div>
                  )}

                  {!canManage && isSelf && (
                    <div className="alert warning" style={{ marginTop: 8 }}>
                      Você pode visualizar seus dados, mas não pode alterar o próprio perfil base.
                    </div>
                  )}
                </section>
              )}

              {/* ── TAB: Permissões ── */}
              {activeTab === "permissoes" && (
                <section className="panel">
                  {selectedUser.role === "ADMIN" ? (
                    <div className="alert success">
                      <ShieldAlert size={16} />
                      Administradores têm acesso total a todos os módulos. As permissões individuais não se aplicam.
                    </div>
                  ) : (
                    <>
                      {(() => {
                        const overrideCount = Object.keys(selectedUser.modulePermissionOverrides ?? {}).length;
                        return (
                          <div className="perm-model-banner">
                            <span>
                              Modelo de acesso: <strong>{ROLE_LABELS[selectedUser.role]}</strong>
                            </span>
                            {overrideCount > 0 && (
                              <span className="perm-model-override-hint">
                                · {overrideCount} módulo{overrideCount !== 1 ? "s" : ""} com permissões alteradas manualmente
                              </span>
                            )}
                          </div>
                        );
                      })()}

                      <div className="perm-legend">
                        <span className="perm-legend-item">
                          <CheckSquare size={13} className="perm-icon-default" /> Padrão do modelo
                        </span>
                        <span className="perm-legend-item">
                          <CheckSquare size={13} className="perm-icon-custom" /> Alterado manualmente
                        </span>
                        <span className="perm-legend-item">
                          <Square size={13} className="perm-icon-none" /> Sem permissão
                        </span>
                      </div>

                      {canManage && (
                        <div style={{ display: "flex", justifyContent: "flex-end", marginBottom: 8 }}>
                          <button type="button" className="secondary-button" onClick={confirmRestoreDefaults}>
                            <RotateCcw size={14} /> Restaurar modelo padrão
                          </button>
                        </div>
                      )}

                      <div className="perm-table-wrap">
                        {groupedMenus.map(({ group, rows }) => (
                          <div key={group} className="perm-group">
                            <div className="perm-group-label">{group}</div>
                            <table className="perm-table">
                              <thead>
                                <tr>
                                  <th className="perm-th-module">Módulo</th>
                                  {ACTION_COLS.map((c) => (
                                    <th key={c.action} className="perm-th-action" title={c.label}>{c.short}</th>
                                  ))}
                                </tr>
                              </thead>
                              <tbody>
                                {rows.map((menu) => {
                                  const effective = normalizeModulePermission(selectedUser.modulePermissions?.[menu.id]);
                                  const isCustom  = Boolean(selectedUser.modulePermissionOverrides && menu.id in selectedUser.modulePermissionOverrides);
                                  const rolePerms = normalizeModulePermission(roleDefaults[selectedUser.role]?.[menu.id]);
                                  return (
                                    <tr key={menu.id} className={isCustom ? "perm-row-custom" : ""}>
                                      <td className="perm-td-module">{menu.label}</td>
                                      {ACTION_COLS.map((c) => (
                                        <PermRow
                                          key={c.action}
                                          label={`${menu.label} / ${c.label}`}
                                          checked={effective[c.action]}
                                          disabled={!canManage}
                                          isCustom={isCustom && effective[c.action] !== rolePerms[c.action]}
                                          isRoleDefault={rolePerms[c.action]}
                                          onChange={(v) => savePermission(menu.id, c.action, v)}
                                        />
                                      ))}
                                    </tr>
                                  );
                                })}
                              </tbody>
                            </table>
                          </div>
                        ))}
                      </div>
                    </>
                  )}
                </section>
              )}

              {/* ── TAB: Sessões ── */}
              {activeTab === "sessoes" && isAdmin && (
                <section className="panel">
                  <div className="section-heading" style={{ marginBottom: 8 }}>
                    <span>Sessões ativas de {selectedUser.name}</span>
                    <button type="button" className="icon-button" onClick={loadSessions} title="Atualizar">
                      <RefreshCw size={15} className={sessionsLoading ? "spin" : ""} />
                    </button>
                  </div>
                  {!sessionsReady ? (
                    <div className="alert">Carregando sessões…</div>
                  ) : userSessions.length === 0 ? (
                    <div className="alert">Nenhuma sessão ativa para este usuário.</div>
                  ) : (
                    <div className="session-list">
                      {userSessions.map((s) => (
                        <div key={s.sessionId} className="session-item">
                          <Monitor size={16} className="session-icon" />
                          <div className="session-info">
                            <div className="session-device">{simplifyUA(s.userAgent)}</div>
                            <div className="session-meta">
                              {s.ipAddress ?? "IP desconhecido"}
                              <span className="separator">·</span>
                              Início: {formatRelative(s.createdAt)}
                              <span className="separator">·</span>
                              Atividade: {formatRelative(s.lastActivityAt ?? s.createdAt)}
                            </div>
                          </div>
                          <button
                            type="button"
                            className="secondary-button btn-danger-outline session-kill-btn"
                            onClick={() => confirmKillSession(s.userId, s.userName)}
                          >
                            <ShieldOff size={13} /> Encerrar
                          </button>
                        </div>
                      ))}
                    </div>
                  )}

                  <div className="section-heading" style={{ margin: "20px 0 8px" }}>
                    <span>Histórico de acessos</span>
                  </div>
                  {historyError ? (
                    <div className="alert">Não foi possível carregar o histórico.</div>
                  ) : history === null ? (
                    <div className="alert">Carregando histórico…</div>
                  ) : history.length === 0 ? (
                    <div className="alert">Nenhum acesso registrado para este usuário.</div>
                  ) : (
                    <ul className="login-history">
                      {history.map((event) => {
                        const info = LOGIN_EVENT_LABELS[event.action] ?? { label: event.action, tone: "info" as const };
                        return (
                          <li key={event.id} className="login-history-item">
                            <span className={`login-history-dot tone-${info.tone}`} aria-hidden="true" />
                            <div className="login-history-main">
                              <div className="login-history-label">{info.label}</div>
                              <div className="session-meta">
                                {formatDateTime(event.createdAt)}
                                <span className="separator">·</span>
                                {event.ipAddress ?? "IP desconhecido"}
                                <span className="separator">·</span>
                                {simplifyUA(event.userAgent)}
                              </div>
                            </div>
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </section>
              )}

              {/* ── TAB: Senha ── */}
              {activeTab === "senha" && (
                <div className="stack">
                  {/* Admin: reset password for this user */}
                  {canAdminUsers && canManage && !isSelf && (
                    <section className="panel">
                      <div className="section-heading">
                        <div><p>Administração</p><h2>Redefinir senha de {selectedUser.name}</h2></div>
                        <KeyRound size={20} />
                      </div>
                      <div className="form-grid">
                        <PasswordField
                          label="Nova senha"
                          value={pwdForm.password}
                          onChange={(v) => { setLastTemp(null); setPwdForm({ ...pwdForm, password: v }); }}
                        />
                        <div className="users-access-section" style={{ gridColumn: "1 / -1" }}>
                          <label className="users-access-row">
                            <input type="checkbox" checked={pwdForm.mustChangePassword}
                              onChange={(e) => setPwdForm({ ...pwdForm, mustChangePassword: e.target.checked })} />
                            <span className="users-access-label">
                              <strong>Exigir troca de senha no próximo login</strong>
                              <small>O usuário será obrigado a definir uma nova senha ao entrar. A senha definida aqui vale por {VALIDADE_DA_SENHA_TEMPORARIA}</small>
                            </span>
                          </label>
                        </div>
                        <div style={{ display: "flex", gap: 10, gridColumn: "1 / -1" }}>
                          <button type="button" className="secondary-button" onClick={() => {
                            const p = senhaTemporaria();
                            setPwdForm({ ...pwdForm, password: p, mustChangePassword: true });
                            setLastTemp(p);
                          }}>
                            Gerar senha temporária
                          </button>
                          <button type="button" className="primary-button" onClick={confirmResetPassword}>
                            Redefinir senha
                          </button>
                        </div>
                      </div>
                      <div className={`password-hint ${isPasswordValid(pwdForm.password) ? "ok" : "error"}`}>
                        {passwordPolicyMessage(pwdForm.password)}
                      </div>
                      {lastTemp && (
                        <div className="alert warning" style={{ marginTop: 8 }}>
                          Senha temporária gerada: <strong>{lastTemp}</strong>
                          <br /><small>Ainda não salva. Clique em "Redefinir senha" para aplicar.</small>
                        </div>
                      )}
                    </section>
                  )}

                  {/* Self: change own password */}
                  {isSelf && (
                    <section className="panel">
                      <div className="section-heading">
                        <div><p>Minha conta</p><h2>Alterar minha senha</h2></div>
                        <Lock size={20} />
                      </div>
                      <div className="form-grid">
                        <PasswordField label="Senha atual" value={ownPwd.currentPassword}
                          onChange={(v) => setOwnPwd({ ...ownPwd, currentPassword: v })} />
                        <PasswordField label="Nova senha" value={ownPwd.newPassword}
                          onChange={(v) => setOwnPwd({ ...ownPwd, newPassword: v })} />
                        <PasswordField label="Confirmar nova senha" value={ownPwd.confirmPassword}
                          onChange={(v) => setOwnPwd({ ...ownPwd, confirmPassword: v })} />
                        <button type="button" className="primary-button" onClick={doChangeOwnPassword}>
                          Alterar minha senha
                        </button>
                      </div>
                      <div className={`password-hint ${isPasswordValid(ownPwd.newPassword) ? "ok" : "error"}`}>
                        {passwordPolicyMessage(ownPwd.newPassword)}
                      </div>
                      {ownPwd.confirmPassword && (
                        <div className={`password-hint ${ownPwd.newPassword === ownPwd.confirmPassword ? "ok" : "error"}`}>
                          {ownPwd.newPassword === ownPwd.confirmPassword ? "Senhas iguais." : "Senhas diferentes."}
                        </div>
                      )}
                    </section>
                  )}

                  {!canAdminUsers && !isSelf && (
                    <div className="alert warning">Sem permissão para gerenciar senhas.</div>
                  )}
                </div>
              )}
            </>
          )}

          {/* ── Empty state ── */}
          {!showNewForm && !selectedUser && (
            <div className="users-empty panel">
              <p>Selecione um usuário na lista para ver os detalhes.</p>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
