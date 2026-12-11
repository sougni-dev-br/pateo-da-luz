import { contarContagensPendentes } from "./lib/contagensPendentes";
import {
  BadgeDollarSign,
  BarChart3,
  Building2,
  Calculator,
  CalendarCheck,
  CalendarDays,
  ChefHat,
  Tags,
  ClipboardCheck,
  Scale,
  ClipboardList,
  Coins,
  CreditCard,
  Database,
  FileCog,
  FileInput,
  FileSignature,
  Palmtree,
  Gift,
  FileSpreadsheet,
  FileScan,
  HandCoins,
  Droplets,
  FileUser,
  Layers,
  LogOut,
  MessageCircle,
  Megaphone,
  Menu,
  Package,
  ReceiptText,
  RefreshCw,
  ScrollText,
  Shield,
  ShieldAlert,
  ShoppingCart,
  Trash2,
  Truck,
  Users as UsersIcon,
  WalletCards,
  Warehouse,
  X,
  ChartColumn,
  TrendingUp,
  Banknote,
  Bus,
  Clock3,
  Target,
  Store
} from "lucide-react";
import { AnimatePresence, motion } from "framer-motion";
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Navigate, Route, Routes, matchPath, useLocation, useNavigate, useParams } from "react-router-dom";
import { AppUser, addMenuFavorite, getMe, getMenuFavorites, getStockCountSessions, logout, removeMenuFavorite, type PermissionAction } from "./api/client";
import { PageHeader } from "./components/ui";
import { SessionContext } from "./context/SessionContext";
import { MockUserBadge } from "./components/MockUserBadge";
import { Saudacao } from "./design-system/shell/Saudacao";
import { IdleSessionGuard } from "./components/IdleSessionGuard";
import { AvisosNaTela } from "./components/avisos/AvisosNaTela";
import { SinoDeAvisos } from "./components/avisos/SinoDeAvisos";
import { useCentralDeAvisos } from "./components/avisos/useCentralDeAvisos";
import {
  Alert,
  AppShell,
  ContentErrorBoundary,
  HideValuesProvider,
  LoginShell,
  Sidebar,
  SidebarNav,
  Topbar,
  withFavoritesGroup
} from "./design-system";
import type { SidebarSectionGroup } from "./design-system";
import { isMockUserMode, MOCK_USER } from "./lib/mockUser";
import { NavigationGuardContext, type NavGuardFn } from "./lib/navigationGuard";
import { canAccessModule, hasPermission as userHasPermission } from "./lib/permissions";
import { ForcedPasswordChange } from "./pages/ForcedPasswordChange";
import type { ImportTab } from "./pages/ImportsHub";
import { Login } from "./pages/Login";
import { isLocal } from "./utils/env";
import { ROTAS_RH, rotaNovaDe } from "./pages/rh/rotasRh";

const AgendaReservas = lazy(() => import("./pages/reservas/AgendaReservas").then((module) => ({ default: module.AgendaReservas })));
const NovaReserva = lazy(() => import("./pages/reservas/NovaReserva").then((module) => ({ default: module.NovaReserva })));
const Clientes = lazy(() => import("./pages/reservas/clientes/Clientes").then((module) => ({ default: module.Clientes })));
const NovoCliente = lazy(() => import("./pages/reservas/clientes/NovoCliente").then((module) => ({ default: module.NovoCliente })));
const FichaDoCliente = lazy(() => import("./pages/reservas/clientes/FichaDoCliente").then((module) => ({ default: module.FichaDoCliente })));
const Eventos = lazy(() => import("./pages/reservas/eventos/Eventos").then((module) => ({ default: module.Eventos })));
const DetalheDoEvento = lazy(() => import("./pages/reservas/eventos/DetalheDoEvento").then((module) => ({ default: module.DetalheDoEvento })));
const DetalheDaReserva = lazy(() => import("./pages/reservas/DetalheDaReserva").then((module) => ({ default: module.DetalheDaReserva })));
const Audit = lazy(() => import("./pages/Audit").then((module) => ({ default: module.Audit })));
const CatalogImports = lazy(() => import("./pages/CatalogImports").then((module) => ({ default: module.CatalogImports })));
const Cards = lazy(() => import("./pages/Cards").then((module) => ({ default: module.Cards })));
const Cash = lazy(() => import("./pages/Cash").then((module) => ({ default: module.Cash })));
const CmvReal = lazy(() => import("./pages/CmvReal").then((module) => ({ default: module.CmvReal })));
const CmvMetas = lazy(() => import("./pages/CmvMetas").then((module) => ({ default: module.CmvMetas })));
const Dashboard = lazy(() => import("./pages/Dashboard").then((module) => ({ default: module.Dashboard })));
const DocIntake = lazy(() => import("./pages/DocIntake").then((module) => ({ default: module.DocIntake })));
const ImportsHub = lazy(() => import("./pages/ImportsHub").then((module) => ({ default: module.ImportsHub })));
const Inventory = lazy(() => import("./pages/Inventory").then((module) => ({ default: module.Inventory })));
const MasterData = lazy(() => import("./pages/MasterData").then((module) => ({ default: module.MasterData })));
const MonthlyClosing = lazy(() => import("./pages/MonthlyClosing").then((module) => ({ default: module.MonthlyClosing })));
const MonthlyClosurePanel = lazy(() => import("./pages/MonthlyClosurePanel").then((module) => ({ default: module.MonthlyClosurePanel })));
const Payables = lazy(() => import("./pages/Payables").then((module) => ({ default: module.Payables })));
const PaymentMethods = lazy(() => import("./pages/PaymentMethods").then((module) => ({ default: module.PaymentMethods })));
const Products = lazy(() => import("./pages/Products").then((module) => ({ default: module.Products })));
const ProductEditor = lazy(() => import("./pages/products/editor/ProductEditor").then((module) => ({ default: module.ProductEditor })));
const PurchaseOrders = lazy(() => import("./pages/PurchaseOrders").then((module) => ({ default: module.PurchaseOrders })));
const PurchasePlanning = lazy(() => import("./pages/PurchasePlanning").then((module) => ({ default: module.PurchasePlanning })));
const Purchases = lazy(() => import("./pages/Purchases").then((module) => ({ default: module.Purchases })));
const Revenue = lazy(() => import("./pages/Revenue").then((module) => ({ default: module.Revenue })));
const FaturamentoSalao = lazy(() => import("./pages/FaturamentoSalao").then((module) => ({ default: module.FaturamentoSalao })));
const AnaliseSalao = lazy(() => import("./pages/AnaliseSalao").then((module) => ({ default: module.AnaliseSalao })));
const DeliveryIfood = lazy(() => import("./pages/DeliveryIfood").then((module) => ({ default: module.DeliveryIfood })));
const IfoodSettings = lazy(() => import("./pages/IfoodSettings").then((module) => ({ default: module.IfoodSettings })));
const Delivery = lazy(() => import("./pages/Delivery").then((module) => ({ default: module.Delivery })));
const DeliverySettings = lazy(() => import("./pages/DeliverySettings").then((module) => ({ default: module.DeliverySettings })));
const Receivables = lazy(() => import("./pages/Receivables").then((module) => ({ default: module.Receivables })));
const IfoodExpenses = lazy(() => import("./pages/IfoodExpenses").then((module) => ({ default: module.IfoodExpenses })));
const Suppliers = lazy(() => import("./pages/Suppliers").then((module) => ({ default: module.Suppliers })));
const Companies = lazy(() => import("./pages/Companies").then((module) => ({ default: module.Companies })));
const Funcionarios = lazy(() => import("./pages/Funcionarios").then((module) => ({ default: module.Funcionarios })));
const Escala = lazy(() => import("./pages/Escala").then((module) => ({ default: module.Escala })));
const Folha = lazy(() => import("./pages/Folha").then((module) => ({ default: module.Folha })));
const Decimo13 = lazy(() => import("./pages/Decimo13").then((module) => ({ default: module.Decimo13 })));
const FolhaGorjeta = lazy(() => import("./pages/FolhaGorjeta").then((module) => ({ default: module.FolhaGorjeta })));
const ExtratoRh = lazy(() => import("./pages/ExtratoRh").then((module) => ({ default: module.ExtratoRh })));
const Ponto = lazy(() => import("./pages/rh/Ponto").then((module) => ({ default: module.Ponto })));
const ImportarFicha = lazy(() => import("./pages/rh/ImportarFicha").then((module) => ({ default: module.ImportarFicha })));
const Brindes = lazy(() => import("./pages/rh/Brindes").then((module) => ({ default: module.Brindes })));
const Ocorrencias = lazy(() => import("./pages/rh/Ocorrencias").then((module) => ({ default: module.Ocorrencias })));
const Ferias = lazy(() => import("./pages/rh/Ferias").then((module) => ({ default: module.Ferias })));
const Rescisoes = lazy(() => import("./pages/rh/Rescisoes").then((module) => ({ default: module.Rescisoes })));
const Extras = lazy(() => import("./pages/Extras").then((module) => ({ default: module.Extras })));
const FichasCadastrais = lazy(() => import("./pages/rh/fichas/FichasCadastrais").then((module) => ({ default: module.FichasCadastrais })));
const Requisitions = lazy(() => import("./pages/Requisitions").then((module) => ({ default: module.Requisitions })));
const ConversoesDeUnidade = lazy(() => import("./pages/ConversoesDeUnidade").then((module) => ({ default: module.ConversoesDeUnidade })));
const Users = lazy(() => import("./pages/Users").then((module) => ({ default: module.Users })));
const FichasTecnicas = lazy(() => import("./pages/cardapio/fichas/FichasTecnicas").then((module) => ({ default: module.FichasTecnicas })));
const PainelEventos = lazy(() => import("./pages/operacao/eventos/PainelEventos").then((module) => ({ default: module.PainelEventos })));
const Pdv = lazy(() => import("./pages/pdv/Pdv").then((module) => ({ default: module.Pdv })));
const InicioDoPdv = lazy(() => import("./pages/pdv/InicioDoPdv").then((module) => ({ default: module.InicioDoPdv })));
const TurnoDoCaixa = lazy(() => import("./pages/pdv/TurnoDoCaixa").then((module) => ({ default: module.TurnoDoCaixa })));
const CadastrosDoPdv = lazy(() => import("./pages/pdv/CadastrosDoPdv").then((module) => ({ default: module.CadastrosDoPdv })));
const RelatoriosDoPdv = lazy(() => import("./pages/pdv/relatorios/RelatoriosDoPdv").then((module) => ({ default: module.RelatoriosDoPdv })));
const FiscalDoPdv = lazy(() => import("./pages/pdv/fiscal/FiscalDoPdv").then((module) => ({ default: module.FiscalDoPdv })));
const Calendario = lazy(() => import("./pages/calendario/Calendario").then((module) => ({ default: module.Calendario })));
const LousaDaEquipe = lazy(() => import("./pages/calendario/lousa/LousaDaEquipe").then((module) => ({ default: module.LousaDaEquipe })));
const RadarInsumos = lazy(() => import("./pages/cardapio/radar/RadarInsumos").then((module) => ({ default: module.RadarInsumos })));
const Plaquinhas = lazy(() => import("./pages/cardapio/plaquinhas/Plaquinhas").then((module) => ({ default: module.Plaquinhas })));
const DRE = lazy(() => import("./pages/DRE").then((module) => ({ default: module.DRE })));
const SupplierCycles = lazy(() => import("./pages/SupplierCycles").then((module) => ({ default: module.SupplierCycles })));
const Desperdicio = lazy(() => import("./pages/desperdicio/Desperdicio").then((module) => ({ default: module.Desperdicio })));
const Reimbursements = lazy(() => import("./pages/Reimbursements").then((module) => ({ default: module.Reimbursements })));
const Parcelamentos = lazy(() => import("./pages/Parcelamentos").then((module) => ({ default: module.Parcelamentos })));
const ColetaOleo = lazy(() => import("./pages/ColetaOleo").then((module) => ({ default: module.ColetaOleo })));
const Planejamento = lazy(() => import("./pages/Planejamento").then((module) => ({ default: module.Planejamento })));
const TaxPayments = lazy(() => import("./pages/TaxPayments").then((module) => ({ default: module.TaxPayments })));
const Notifications = lazy(() => import("./pages/Notifications").then((module) => ({ default: module.Notifications })));
const Comunicados = lazy(() => import("./pages/comunicados/Comunicados").then((module) => ({ default: module.Comunicados })));
// Rota /design-system: dev-only (isLocal). Em prod, o ternario resolve para null
// no build e Vite tree-shake o chunk. Nao aparece na sidebar (nao esta em sections).
const DesignSystem = isLocal
  ? lazy(() => import("./pages/DesignSystem").then((module) => ({ default: module.DesignSystem })))
  : null;

type InventoryView = "overview" | "movements" | "counting" | "inventory" | "reports";

type SectionDefinition = {
  id: string;
  label: string;
  icon: typeof BarChart3;
  showInSidebar: boolean;
  group: string;
  path: string;
  matchers: string[];
  /** Contexto do módulo exibido como description do PageHeader (regra Fase 5). */
  description?: string;
  /**
   * Menu do catalogo de permissoes usado para autorizar a secao, quando difere do `id`.
   * Serve para telas auxiliares que nao sao um modulo proprio no catalogo — a permissao
   * e herdada do modulo que a tela realmente opera (ex.: Planejamento de compra gera
   * pedidos de compra, entao herda "purchase-orders").
   */
  permissionId?: string;
  /**
   * Secoes que agregam varios modulos do catalogo (o backend cataloga por plataforma).
   * Liberada quando o usuario tem "view" em pelo menos um deles.
   */
  permissionAnyOf?: readonly string[];
  /**
   * Se true, o AppShell nao renderiza o <PageHeader> global — a propria
   * tela cuida do cabeçalho (evita duplicacao com a topbar mobile).
   */
  hidePageHeader?: boolean;
  /** Como hidePageHeader, mas só nestes caminhos (a seção tem outras telas que usam o cabeçalho global). */
  hidePageHeaderPaths?: readonly string[];
};

const sections = [
  { id: "dashboard", label: "Dashboard", icon: BarChart3, showInSidebar: true, group: "Visão geral", path: "/", matchers: ["/", "/dashboard"], hidePageHeader: true },
  { id: "calendar", label: "Calendário", icon: CalendarDays, showInSidebar: true, group: "Visão geral", path: "/calendario", matchers: ["/calendario"], description: "O mês do restaurante: eventos, folgas, anotações e datas comemorativas", hidePageHeader: true },
  { id: "calendar-board", label: "Modo Lousa", icon: CalendarDays, showInSidebar: false, group: "Visão geral", path: "/calendario/lousa", matchers: ["/calendario/lousa"], hidePageHeader: true },
  // /pdv é a tela inicial do PDV: abre para quem tem qualquer tela do PDV. A venda (/pdv/vender) exige o PDV.
  { id: "pdv", label: "PDV", icon: Store, showInSidebar: true, group: "PDV", path: "/pdv", matchers: ["/pdv"], permissionAnyOf: ["pdv", "pdv-turno", "pdv-cadastros", "pdv-fiscal", "pdv-relatorios"], hidePageHeader: true },
  { id: "pdv-vender", label: "PDV", icon: Store, showInSidebar: false, group: "PDV", path: "/pdv/vender", matchers: ["/pdv/vender"], permissionId: "pdv", hidePageHeader: true },
  { id: "pdv-turno", label: "Turno do caixa", icon: Store, showInSidebar: true, group: "PDV", path: "/pdv/turno", matchers: ["/pdv/turno"], hidePageHeader: true },
  { id: "pdv-cadastros", label: "Cadastros do PDV", icon: Store, showInSidebar: true, group: "PDV", path: "/pdv/cadastros", matchers: ["/pdv/cadastros"], hidePageHeader: true },
  { id: "pdv-fiscal", label: "Fiscal do PDV", icon: Store, showInSidebar: true, group: "PDV", path: "/pdv/fiscal", matchers: ["/pdv/fiscal"], hidePageHeader: true },
  { id: "pdv-relatorios", label: "Relatórios do PDV", icon: Store, showInSidebar: true, group: "PDV", path: "/pdv/relatorios", matchers: ["/pdv/relatorios"], hidePageHeader: true },
  { id: "purchases", label: "Compras", icon: ReceiptText, showInSidebar: true, group: "Operação", path: "/compras", matchers: ["/compras", "/compras/nova", "/compras/:id/editar"], description: "Registro e controle de compras do período", hidePageHeaderPaths: ["/compras"] },
  { id: "purchase-orders", label: "Pedidos de compra", icon: ClipboardList, showInSidebar: true, group: "Operação", path: "/compras/pedidos", matchers: ["/compras/pedidos"], description: "Do pedido gerado pela requisição ou pelo planejamento até a entrega: revisão, aprovação, envio ao fornecedor e recebimento." },
  { id: "events", label: "Painel de eventos", icon: CalendarDays, showInSidebar: true, group: "Operação", path: "/operacao/eventos", matchers: ["/operacao/eventos"], description: "Eventos do centro de convenções, do teatro e grupos: histórico de cada um e sugestão de buffet para cada dia" },
  { id: "oil-collections", label: "Coleta de óleo", icon: Droplets, showInSidebar: true, group: "Operação", path: "/operacao/coleta-oleo", matchers: ["/operacao/coleta-oleo"], description: "Certificados de destino final do óleo de fritura e conferência do PIX da coleta" },
  { id: "reservations", label: "Agenda", icon: CalendarCheck, showInSidebar: true, group: "Reservas & Eventos", path: "/reservas/agenda", matchers: ["/reservas/agenda"], description: "Reservas por dia, semana e mês, com a lotação de cada turno", hidePageHeader: true },
  // Cadastro rápido: tela da própria Agenda; quem não pode criar recebe a explicação na tela.
  { id: "reservations-new", label: "Nova reserva", icon: CalendarCheck, showInSidebar: false, group: "Reservas & Eventos", path: "/reservas/nova", matchers: ["/reservas/nova"], permissionId: "reservations", description: "Telefone, tipo, data, turno e pessoas; o restante é opcional", hidePageHeader: true },
  // Antes de "reservations-detail": "/reservas/eventos" e "/reservas/clientes" também casariam com "/reservas/:id".
  { id: "reservation-events", label: "Eventos reservados", icon: CalendarDays, showInSidebar: true, group: "Reservas & Eventos", path: "/reservas/eventos", matchers: ["/reservas/eventos", "/reservas/eventos/:id"], description: "Orçamentos, funil comercial, parcelas e programação dos eventos", hidePageHeader: true },
  { id: "customers", label: "Clientes", icon: UsersIcon, showInSidebar: true, group: "Reservas & Eventos", path: "/reservas/clientes", matchers: ["/reservas/clientes", "/reservas/clientes/novo", "/reservas/clientes/:id"], description: "Base de clientes, consentimento para divulgação e histórico de visitas", hidePageHeader: true },
  // Depois de "reservations-new": a primeira rota que casar é a usada, e "/reservas/nova" também casaria aqui.
  { id: "reservations-detail", label: "Reserva", icon: CalendarCheck, showInSidebar: false, group: "Reservas & Eventos", path: "/reservas/agenda", matchers: ["/reservas/:id"], permissionId: "reservations", description: "Dados, chegada, consumo e histórico da reserva", hidePageHeader: true },
  { id: "payables", label: "Contas a pagar", icon: WalletCards, showInSidebar: true, group: "Financeiro", path: "/financeiro/contas-a-pagar", matchers: ["/financeiro/contas-a-pagar"] },
  { id: "installment-plans", label: "Parcelamentos", icon: WalletCards, showInSidebar: true, group: "Financeiro", path: "/financeiro/parcelamentos", matchers: ["/financeiro/parcelamentos"], description: "Dívidas parceladas com fornecedores: cada parcela vira uma conta a pagar" },
  { id: "receivables", label: "Contas a receber", icon: WalletCards, showInSidebar: true, group: "Financeiro", path: "/financeiro/contas-a-receber", matchers: ["/financeiro/contas-a-receber"], description: "Repasses do iFood, 99 Food e Keeta, eventos, coleta de óleo e outros valores a receber" },
  { id: "ifood-expenses", label: "Despesas iFood", icon: WalletCards, showInSidebar: true, group: "Financeiro", path: "/financeiro/despesas-ifood", matchers: ["/financeiro/despesas-ifood"], description: "Comissão, entrega, marketing e taxas mensais iFood" },
  { id: "revenue", label: "Faturamento", icon: BadgeDollarSign, showInSidebar: true, group: "Financeiro", path: "/financeiro/faturamento", matchers: ["/financeiro/faturamento"], description: "Receita por canal, por dia e por lançamento: salão, delivery e eventos.", hidePageHeader: true },
  { id: "faturamento-salao", label: "Salão (Agile PDV)", icon: BadgeDollarSign, showInSidebar: true, group: "Financeiro", path: "/financeiro/faturamento-salao", matchers: ["/financeiro/faturamento-salao"], description: "Faturamento do salão sincronizado automaticamente pelo agente do PDV", hidePageHeader: true },
  { id: "analise-salao", label: "Análise do Salão", icon: ChartColumn, showInSidebar: true, group: "Financeiro", path: "/financeiro/analise-salao", matchers: ["/financeiro/analise-salao"], description: "Cancelamentos e vendas por funcionário, a partir das vendas do PDV", hidePageHeader: true },
  { id: "planning", label: "Planejamento", icon: TrendingUp, showInSidebar: true, group: "Financeiro", path: "/financeiro/planejamento", matchers: ["/financeiro/planejamento"], description: "Comparativo ano a ano do Salão: vendas, clientes e ticket médio por turno" },
  { id: "delivery", label: "Delivery", icon: Truck, showInSidebar: true, group: "Financeiro", path: "/financeiro/delivery", matchers: ["/financeiro/delivery", "/financeiro/delivery-ifood"], permissionAnyOf: ["delivery-ifood", "delivery-noventa-nove", "delivery-keeta"], description: "Faturamento delivery iFood + 99 Food + Keeta — taxas, promoções e repasses" },
  { id: "cards", label: "Cartões", icon: CreditCard, showInSidebar: true, group: "Financeiro", path: "/financeiro/cartoes", matchers: ["/financeiro/cartoes"] },
  { id: "cash", label: "Caixa", icon: BadgeDollarSign, showInSidebar: true, group: "Financeiro", path: "/financeiro/caixa", matchers: ["/financeiro/caixa"] },
  { id: "cmv-real", label: "CMV Real", icon: Calculator, showInSidebar: true, group: "CMV", path: "/cmv/real", matchers: ["/cmv/real"] },
  { id: "cmv-metas", label: "Metas de CMV", icon: Target, showInSidebar: true, group: "CMV", path: "/cmv/metas", matchers: ["/cmv/metas"], permissionId: "cmv-real", description: "Meta de CMV % por mês e por setor: realizado, projeção e quanto ainda dá para comprar", hidePageHeader: true },
  // O matcher precisa cobrir /:yearMonth, senao "Mes anterior" e "Proximo mes"
  // saem da secao: findSectionByPath casa com end:true, o guard nao acha secao
  // nenhuma e redireciona em silencio para o fallback. Na pratica a tela ficava
  // presa no mes corrente.
  { id: "monthly-closing", label: "Fechamento mensal", icon: FileCog, showInSidebar: true, group: "CMV", path: "/cmv/fechamento-mensal", matchers: ["/cmv/fechamento-mensal", "/cmv/fechamento-mensal/:yearMonth"] },
  { id: "inventory", label: "Visão Geral", icon: Warehouse, showInSidebar: true, group: "Estoque", path: "/estoque/visao-geral", matchers: ["/estoque/visao-geral"] },
  { id: "products", label: "Produtos", icon: Package, showInSidebar: true, group: "Estoque", path: "/estoque/produtos", matchers: ["/estoque/produtos", "/estoque/produtos/novo", "/estoque/produtos/:id/editar"] },
  { id: "inventory-movements", label: "Movimentações", icon: Truck, showInSidebar: true, group: "Estoque", path: "/estoque/movimentacoes", matchers: ["/estoque/movimentacoes"] },
  { id: "inventory-waste", label: "Desperdício", icon: Trash2, showInSidebar: true, group: "Estoque", path: "/estoque/desperdicio", matchers: ["/estoque/desperdicio"], description: "Perdas de insumo por motivo, setor e produto" },
  { id: "inventory-counting", label: "Contagem de Estoque", icon: ClipboardList, showInSidebar: true, group: "Estoque", path: "/estoque/contagens", matchers: ["/estoque/contagens", "/estoque/contagens/:sessionId/lancar"] },
  { id: "inventory-official", label: "Inventário", icon: FileSpreadsheet, showInSidebar: true, group: "Estoque", path: "/estoque/inventario", matchers: ["/estoque/inventario"] },
  // Tela auxiliar do fluxo Contagem -> Pedido de compra. Nao aparece no menu e a permissao
  // e herdada de "purchase-orders" (ver permissionId): quem pode gerar pedido pode planejar.
  { id: "purchase-planning", label: "Planejamento de compra", icon: ShoppingCart, showInSidebar: false, group: "Operação", path: "/estoque/planejamento-compra", matchers: ["/estoque/planejamento-compra"], permissionId: "purchase-orders", hidePageHeader: true },
  { id: "inventory-reports", label: "Relatórios", icon: BarChart3, showInSidebar: true, group: "Estoque", path: "/estoque/relatorios", matchers: ["/estoque/relatorios"] },
  { id: "requisitions", label: "Requisições", icon: ClipboardCheck, showInSidebar: true, group: "Estoque", path: "/estoque/requisicoes", matchers: ["/estoque/requisicoes"] },
  // Rotina do estoquista: produtos sem conversão de unidade cadastrada. A permissão é a de Requisições: quem requisita
  // e quem acerta a unidade são as mesmas pessoas, e o servidor mapeia /inventory/requisitions/conversions para ela.
  { id: "inventory-conversions", label: "Conversões", icon: Scale, showInSidebar: true, group: "Estoque", path: "/estoque/conversoes", matchers: ["/estoque/conversoes"], permissionId: "requisitions", description: "Produtos que ainda não têm a conversão de unidade cadastrada: quanto pesa 1 peça, quantas unidades tem 1 caixa" },
  { id: "dishes", label: "Fichas Técnicas", icon: ChefHat, showInSidebar: true, group: "Cardápio", path: "/cardapio/fichas-tecnicas", matchers: ["/cardapio/fichas-tecnicas"] },
  { id: "radar-insumos", label: "Radar de insumos", icon: TrendingUp, showInSidebar: true, group: "Cardápio", path: "/cardapio/radar-insumos", matchers: ["/cardapio/radar-insumos"], permissionId: "inventory-costs", description: "Quais insumos subiram ou caíram nas compras e quanto muda o custo das fichas se um for trocado por outro" },
  { id: "buffet-plates", label: "Plaquinhas do buffet", icon: Tags, showInSidebar: true, group: "Cardápio", path: "/cardapio/plaquinhas", matchers: ["/cardapio/plaquinhas"], description: "Monte a lista do buffet ou do coffee break e imprima as plaquinhas em português e inglês" },
  { id: "dre", label: "DRE Gerencial", icon: BarChart3, showInSidebar: true, group: "Financeiro", path: "/financeiro/dre", matchers: ["/financeiro/dre"] },
  { id: "tax-payments", label: "Impostos e Guias", icon: ScrollText, showInSidebar: true, group: "Financeiro", path: "/financeiro/impostos", matchers: ["/financeiro/impostos"] },
  { id: "supplier-cycles", label: "Ciclos de fornecedor", icon: RefreshCw, showInSidebar: true, group: "Financeiro", path: "/financeiro/ciclos-fornecedor", matchers: ["/financeiro/ciclos-fornecedor"], description: "Agrupa compras por fornecedor para pagamento consolidado" },
  { id: "reimbursements", label: "Reembolsos", icon: HandCoins, showInSidebar: true, group: "Financeiro", path: "/financeiro/reembolsos", matchers: ["/financeiro/reembolsos"], description: "Compras pagas do bolso de um funcionário: conferir os comprovantes e gerar um título só para a pessoa" },
  { id: "suppliers", label: "Fornecedores", icon: Truck, showInSidebar: true, group: "Cadastros", path: "/cadastros/fornecedores", matchers: ["/cadastros/fornecedores"], description: "Cadastro utilizado em compras, pagamentos e relatórios financeiros" },
  { id: "companies", label: "Empresas", icon: Building2, showInSidebar: true, group: "Cadastros", path: "/cadastros/empresas", matchers: ["/cadastros/empresas"] },
  // Grupos Pessoas e Folha (14/10/2026; antes um grupo RH só, de 01/10/2026): rotinas de
  // pessoal separadas no menu, cada uma com a permissão que já tinha. Os endereços antigos
  // (/pessoal/...) ficam nos matchers só até o <Navigate> levar para o novo — sem isso o
  // guard não acharia a seção e mandaria para a primeira tela permitida antes do redirecionamento.
  { id: "employees", label: "Funcionários", icon: UsersIcon, showInSidebar: true, group: "Pessoas", path: ROTAS_RH.funcionarios, matchers: [ROTAS_RH.funcionarios, ROTAS_RH.importarFicha, "/pessoal", "/pessoal/funcionarios"], description: "Cadastro de funcionários — base para escala, VT e folha de pagamento" },
  { id: "employee-forms", label: "Fichas cadastrais", icon: FileUser, showInSidebar: true, group: "Pessoas", path: ROTAS_RH.fichas, matchers: [ROTAS_RH.fichas, `${ROTAS_RH.fichas}/:id`], description: "Link para a pessoa preencher a ficha e mandar os documentos pelo celular; conferência, impressão e admissão" },
  { id: "schedule", label: "Escala", icon: CalendarDays, showInSidebar: true, group: "Pessoas", path: ROTAS_RH.escala, matchers: [ROTAS_RH.escala, "/pessoal/escala"], description: "Escala mensal de folgas (6×1 / 5×2) — domingos e feriados destacados; base para o cálculo do VT" },
  // Férias: período e prazo calculados da data de registro; usa a permissão da Folha ("payroll"),
  // a mesma das rotas /payroll/ferias.
  { id: "ferias", label: "Férias", icon: Palmtree, showInSidebar: true, group: "Pessoas", path: ROTAS_RH.ferias, matchers: [ROTAS_RH.ferias], permissionId: "payroll", description: "Programação de férias: período aquisitivo, prazo para gozo, alerta de vencimento e datas decididas" },
  { id: "brindes", label: "Brindes", icon: Gift, showInSidebar: true, group: "Pessoas", path: ROTAS_RH.brindes, matchers: [ROTAS_RH.brindes], permissionId: "payroll", description: "Brinde de Natal e outras datas: lista dos funcionários ativos e quem já recebeu, com data e PDF para a assinatura de quem retira" },
  // Ocorrências descontam pontos da gorjeta do ciclo; módulo próprio para o admin liberar a quem registra.
  { id: "employee-occurrences", label: "Ocorrências", icon: ShieldAlert, showInSidebar: true, group: "Pessoas", path: ROTAS_RH.ocorrencias, matchers: [ROTAS_RH.ocorrencias], description: "Atrasos, uniforme e outras situações da equipe: cada ocorrência desconta pontos da gorjeta do ciclo" },
  // A antiga "Folha e VT" virou três telas; as três usam a permissão da Folha ("payroll"),
  // a mesma de antes: ninguém perde nem ganha acesso com a divisão.
  { id: "payroll-ponto", label: "Ponto", icon: Clock3, showInSidebar: true, group: "Folha", path: ROTAS_RH.ponto, matchers: [ROTAS_RH.ponto], permissionId: "payroll", description: "Faltas, atrasos, horas extras e adicional noturno do mês pela CLT: importa o relógio, lança o papel e fecha para a folha" },
  { id: "payroll-quinzena", label: "1ª quinzena (dia 15)", icon: Banknote, showInSidebar: true, group: "Folha", path: ROTAS_RH.quinzena, matchers: [ROTAS_RH.quinzena], permissionId: "payroll", description: "Quem recebe por quinzena no dia 15: o que está no Contas a Pagar, o que falta lançar e a lista para pagar no banco" },
  { id: "payroll-adiantamento", label: "Adiantamento (dia 20)", icon: Banknote, showInSidebar: true, group: "Folha", path: ROTAS_RH.adiantamento, matchers: [ROTAS_RH.adiantamento], permissionId: "payroll", description: "Quem recebe adiantamento no dia 20: o que está no Contas a Pagar, o que falta lançar e a lista para pagar no banco" },
  { id: "payroll-13o", label: "13º salário", icon: Banknote, showInSidebar: true, group: "Folha", path: ROTAS_RH.decimoTerceiro, matchers: [ROTAS_RH.decimoTerceiro], permissionId: "payroll", description: "1ª e 2ª parcela do 13º: conferir o cálculo, lançar no Contas a Pagar e pagar" },
  { id: "payroll", label: "Folha de pagamento", icon: WalletCards, showInSidebar: true, group: "Folha", path: ROTAS_RH.folha, matchers: [ROTAS_RH.folha, "/pessoal/folha"], description: "Lançamentos do mês (adiantamento, salário, VT, férias), prévia da folha, férias e afastamento" },
  // O Retorno do RH lê e importa o extrato pelas rotas /payroll/tip/extrato*, que o
  // backend autoriza pelo módulo da Gorjeta — por isso herda "payroll-tips".
  { id: "rh-retorno", label: "Retorno do RH", icon: FileInput, showInSidebar: true, group: "Folha", path: ROTAS_RH.retorno, matchers: [ROTAS_RH.retorno], permissionId: "payroll-tips", description: "Extrato da contabilidade (folha do mês e adiantamento): confere, lança no Contas a Pagar e guarda o PDF" },
  { id: "payroll-tips", label: "Apuração de gorjeta", icon: Coins, showInSidebar: true, group: "Folha", path: ROTAS_RH.gorjeta, matchers: [ROTAS_RH.gorjeta, "/pessoal/gorjeta"], description: "Rateio por pontos com presença e rescisões, envio à contabilidade e lista de pagamento" },
  { id: "payroll-vt", label: "Vale-transporte", icon: Bus, showInSidebar: true, group: "Folha", path: ROTAS_RH.vt, matchers: [ROTAS_RH.vt], permissionId: "payroll", description: "VT por quinzena (tarifa e escala): prévia, geração e conferência para pagar" },
  { id: "extras", label: "Extras (diárias)", icon: HandCoins, showInSidebar: true, group: "Folha", path: ROTAS_RH.extras, matchers: [ROTAS_RH.extras, "/pessoal/extras"], description: "Diárias da equipe da casa e de freelancers: lançamento, pagamento e gasto por período" },
  // A rescisão é lançada nas rotas /payroll/termination (módulo da Folha): quem lança
  // a rescisão hoje é quem pode abrir esta tela.
  { id: "rescisoes", label: "Rescisões", icon: FileSignature, showInSidebar: true, group: "Folha", path: ROTAS_RH.rescisoes, matchers: [ROTAS_RH.rescisoes], permissionId: "payroll", description: "Quem saiu ou está saindo, a situação de cada rescisão e o passo a passo para lançar" },
  { id: "import", label: "Importações", icon: FileSpreadsheet, showInSidebar: true, group: "Dados", path: "/dados/importacoes", matchers: ["/dados/importacoes"] },
  { id: "catalog-imports", label: "Importar cadastros", icon: Database, showInSidebar: false, group: "Dados", path: "/dados/importacoes/cadastros", matchers: ["/dados/importacoes/cadastros"] },
  { id: "doc-intake", label: "Leitura de documentos", icon: FileScan, showInSidebar: true, group: "Dados", path: "/dados/leitura-documentos", matchers: ["/dados/leitura-documentos"], description: "Lê nota, boleto ou fatura em PDF e monta o rascunho do lançamento para conferência" },
  { id: "payment-methods", label: "Pagamentos", icon: CreditCard, showInSidebar: true, group: "Configurações", path: "/configuracoes/pagamentos", matchers: ["/configuracoes/pagamentos"] },
  { id: "master-data", label: "Cadastros base", icon: Layers, showInSidebar: true, group: "Configurações", path: "/configuracoes/cadastros-base", matchers: ["/configuracoes/cadastros-base"] },
  { id: "users", label: "Usuários", icon: Shield, showInSidebar: true, group: "Configurações", path: "/configuracoes/usuarios", matchers: ["/configuracoes/usuarios"] },
  { id: "audit", label: "Auditoria", icon: ScrollText, showInSidebar: true, group: "Configurações", path: "/configuracoes/auditoria", matchers: ["/configuracoes/auditoria"] },
  { id: "announcements", label: "Comunicados", icon: Megaphone, showInSidebar: true, group: "Configurações", path: "/configuracoes/comunicados", matchers: ["/configuracoes/comunicados"], description: "Avisos do administrador para a equipe: quem recebeu e quem já leu" },
  { id: "notifications", label: "Notificações WhatsApp", icon: MessageCircle, showInSidebar: true, group: "Configurações", path: "/configuracoes/notificacoes", matchers: ["/configuracoes/notificacoes"], description: "Destinatários e status do resumo diário via WhatsApp" },
  { id: "integracao-delivery", label: "Integrações Delivery", icon: FileCog, showInSidebar: true, group: "Integrações", path: "/configuracoes/integracoes/delivery", matchers: ["/configuracoes/integracoes/delivery", "/configuracoes/integracoes/ifood"], permissionAnyOf: ["integracao-ifood", "integracao-noventa-nove"], description: "Credenciais e cadastro de lojas iFood e 99 Food" }
] as const satisfies readonly SectionDefinition[];

type SectionId = (typeof sections)[number]["id"];
const logoPath = "/logo-pateo-luz.png";

function fallbackSectionAllowedForUser(permissionId: string, user: AppUser) {
  if (user.role === "ESTOQUISTA") {
    return ["inventory", "inventory-counting", "inventory-waste", "requisitions", "purchase-orders"].includes(permissionId);
  }

  if (user.role === "VISUALIZACAO") {
    return !["import", "catalog-imports", "cash", "users", "audit", "announcements"].includes(permissionId);
  }

  return true;
}

/**
 * Menu do catalogo que autoriza a secao. Telas auxiliares declaram `permissionId`
 * para herdar a permissao do modulo que operam em vez de exigir um menu proprio.
 */
function permissionIdForSection(sectionId: SectionId): string {
  const section = sections.find((item) => item.id === sectionId) as SectionDefinition | undefined;
  return section?.permissionId ?? sectionId;
}

function sectionAllowedForUser(sectionId: SectionId, user: AppUser) {
  const section = sections.find((item) => item.id === sectionId) as SectionDefinition | undefined;

  // Secao agregadora: basta ter acesso a uma das plataformas que ela reune.
  if (section?.permissionAnyOf?.length) {
    return section.permissionAnyOf.some((moduleId) => canAccessModule(user, moduleId));
  }

  const permissionId = permissionIdForSection(sectionId);
  if (user.modulePermissions?.[permissionId]) return canAccessModule(user, permissionId);
  const level = user.menuPermissions?.[permissionId];
  if (level) return level === "VIEW" || level === "FULL";
  // Ultimo recurso — so alcancavel por usuario sem mapa de permissoes (mock dev).
  return fallbackSectionAllowedForUser(permissionId, user);
}

function findSectionByPath(pathname: string) {
  return sections.find((section) =>
    section.matchers.some((matcher) => matchPath({ path: matcher, end: true }, pathname))
  ) ?? null;
}

type InventoryRouteViewProps = {
  user: AppUser;
  initialView: InventoryView;
  onOpenProducts: () => void;
  onOpenPurchaseOrders: () => void;
};

function InventoryRouteView({ user, initialView, onOpenProducts, onOpenPurchaseOrders }: InventoryRouteViewProps) {
  const navigate = useNavigate();
  const { sessionId } = useParams<{ sessionId?: string }>();

  return (
    <Inventory
      user={user}
      initialView={initialView}
      countSessionId={sessionId ?? null}
      onOpenProducts={onOpenProducts}
      onOpenPurchaseOrders={onOpenPurchaseOrders}
      onOpenCountSessionRoute={(id) => navigate(`/estoque/contagens/${id}/lancar`)}
      onCloseCountSessionRoute={() => navigate("/estoque/contagens")}
    />
  );
}

// Endereços antigos do grupo Pessoal: leva para o equivalente em /rh, com a busca.
function RedirecionaPessoal({ fallback }: { fallback: string }) {
  const { pathname, search } = useLocation();
  return <Navigate to={rotaNovaDe(pathname, search) ?? fallback} replace />;
}

export function App() {
  const navigate = useNavigate();
  const location = useLocation();
  const [importsTab, setImportsTab] = useState<ImportTab>("revenue");
  const [cashEntryId, setCashEntryId] = useState<string | null>(null);
  // mock-user (dev-only): bypassa auth e usa um AppUser sintetico. Sempre
  // avaliado no mount — se ligar ?mock-user=1 apos start, e preciso reload.
  const mockMode = isMockUserMode();
  const [user, setUser] = useState<AppUser | null>(mockMode ? MOCK_USER : null);
  const [checkingSession, setCheckingSession] = useState(!mockMode);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [hideSensitiveValues, setHideSensitiveValues] = useState(() => window.localStorage.getItem("hideSensitiveValues") === "true");
  const [favorites, setFavorites] = useState<string[]>([]);
  // Menu recolhido e' preferencia de quem usa, nao estado de navegacao: fica no
  // localStorage para a tela abrir do jeito que ele deixou.
  const [sidebarCollapsed, setSidebarCollapsed] = useState(
    () => window.localStorage.getItem("sidebarCollapsed") === "true"
  );
  // Modulo que o usuario tentou abrir sem permissao — usado para explicar o redirecionamento.
  const [deniedSectionLabel, setDeniedSectionLabel] = useState<string | null>(null);
  // Contagens CONCLUIDAS ainda nao convertidas em inventario — usado no badge
  // do item "Contagem de Estoque" no sidebar. Derivado do endpoint que a Inventory ja consome.
  const [pendingCountSessionCount, setPendingCountSessionCount] = useState(0);
  const contentRef = useRef<HTMLElement | null>(null);

  const toggleSensitiveValues = () => {
    const next = !hideSensitiveValues;
    window.localStorage.setItem("hideSensitiveValues", String(next));
    setHideSensitiveValues(next);
  };

  const toggleSidebarCollapsed = useCallback(() => {
    setSidebarCollapsed((atual) => {
      const proximo = !atual;
      window.localStorage.setItem("sidebarCollapsed", String(proximo));
      return proximo;
    });
  }, []);

  // Ctrl+B / Cmd+B: o atalho que editor e navegador ja usam para a mesma coisa.
  // Ignorado enquanto o foco esta num campo de texto, onde Ctrl+B pode ser negrito.
  useEffect(() => {
    function aoTeclar(evento: KeyboardEvent) {
      if (evento.key?.toLowerCase() !== "b" || !(evento.ctrlKey || evento.metaKey) || evento.altKey) return;
      const alvo = evento.target as HTMLElement | null;
      const editando = alvo?.isContentEditable
        || ["INPUT", "TEXTAREA", "SELECT"].includes(alvo?.tagName ?? "");
      if (editando) return;
      evento.preventDefault();
      toggleSidebarCollapsed();
    }
    window.addEventListener("keydown", aoTeclar);
    return () => window.removeEventListener("keydown", aoTeclar);
  }, [toggleSidebarCollapsed]);

  const sessionContextValue = useMemo(() => ({
    user,
    setUser,
    hideSensitiveValues,
    toggleSensitiveValues,
    canAccessSection: (sectionId: string) => user ? sectionAllowedForUser(sectionId as SectionId, user) : false,
    hasPermission: (moduleId: string, action: PermissionAction) => userHasPermission(user, moduleId, action)
  }), [hideSensitiveValues, user]);

  // Guard global de navegação: páginas com edições não salvas (ex.: Escala)
  // registram um confirm aqui, e handleNavigate o consulta antes de sair.
  const navGuardRef = useRef<NavGuardFn | null>(null);
  // O aviso de inatividade na frente suspende painel, toast e modal.
  const [avisoDeInatividade, setAvisoDeInatividade] = useState(false);

  const visibleSections = user
    ? sections.filter((section) => section.showInSidebar && sectionAllowedForUser(section.id, user))
    : sections.filter((section) => section.showInSidebar);

  // O Calendário não muda a tela de entrada de quem não tem o Dashboard: só vira entrada se for a única.
  const fallbackSection = visibleSections.find((section) => section.id !== "calendar") ?? visibleSections[0] ?? sections.find((section) => section.id === "inventory") ?? sections[0];
  const matchedSection = findSectionByPath(location.pathname);
  const effectiveSection = matchedSection && (!user || sectionAllowedForUser(matchedSection.id, user))
    ? matchedSection
    : fallbackSection;
  const activeLabel = effectiveSection.label;
  const activeGroup = effectiveSection.group;
  const groupedSections = visibleSections.reduce<Array<{ group: string; items: typeof visibleSections }>>((groups, section) => {
    const current = groups.find((group) => group.group === section.group);
    if (current) current.items.push(section);
    else groups.push({ group: section.group, items: [section] });
    return groups;
  }, []);

  useEffect(() => {
    if (mockMode) return;
    getMe()
      .then((me) => {
        setUser(me);
        return getMenuFavorites().then(setFavorites).catch(() => undefined);
      })
      .catch(() => setUser(null))
      .finally(() => setCheckingSession(false));
  }, [mockMode]);

  const centralDeAvisos = useCentralDeAvisos({
    user,
    setUser,
    ativo: !mockMode && !checkingSession,
    telas: sections,
    telaAtual: user && matchedSection && sectionAllowedForUser(matchedSection.id, user) ? matchedSection : null,
    caminho: location.pathname,
    podeVer: (telaId, alvo) => sectionAllowedForUser(telaId as SectionId, alvo),
    guarda: navGuardRef,
    navegar: (caminho) => {
      setMobileMenuOpen(false);
      navigate(caminho);
      scrollToPageTop();
    }
  });

  useEffect(() => {
    if (!user || checkingSession) return;
    if (matchedSection && sectionAllowedForUser(matchedSection.id, user)) return;
    // Redirecionar em silencio faz o usuario acreditar que a tela quebrou (ele clica em
    // "Planejar compra" e cai em Compras sem explicacao). Sempre avisar qual modulo foi
    // negado, para que o pedido de acesso ao administrador seja objetivo.
    if (matchedSection) setDeniedSectionLabel(matchedSection.label);
    navigate(fallbackSection.path, { replace: true });
  }, [checkingSession, fallbackSection.path, matchedSection, navigate, user]);

  useEffect(() => {
    if (!deniedSectionLabel) return;
    const timer = window.setTimeout(() => setDeniedSectionLabel(null), 12000);
    return () => window.clearTimeout(timer);
  }, [deniedSectionLabel]);

  // Badge de contagens prontas para virar pedido: refetch em mudanca de rota (natural,
  // sem polling). Falhas silenciosas: badge simplesmente nao renderiza se usuario nao
  // tiver permissao no endpoint.
  useEffect(() => {
    if (mockMode) return;
    if (!user || checkingSession) return;
    let active = true;
    getStockCountSessions()
      .then((rows) => {
        if (!active) return;
        setPendingCountSessionCount(contarContagensPendentes(rows));
      })
      .catch(() => { if (active) setPendingCountSessionCount(0); });
    return () => { active = false; };
    // Depende do id, não do objeto: reler o acesso porque chegou um aviso não pode renovar a sessão parada.
  }, [mockMode, user?.id, checkingSession, location.pathname]);

  useEffect(() => {
    if (!mobileMenuOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setMobileMenuOpen(false);
    };
    document.addEventListener("keydown", onKeyDown);
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", onKeyDown);
      document.body.style.overflow = previousOverflow;
    };
  }, [mobileMenuOpen]);

  // Rede de seguranca: qualquer troca de rota fecha o drawer, independentemente
  // do caminho de navegacao que disparou.
  useEffect(() => {
    setMobileMenuOpen(false);
  }, [location.pathname]);

  function scrollToPageTop() {
    requestAnimationFrame(() => {
      window.scrollTo({ top: 0, behavior: "smooth" });
      contentRef.current?.scrollTo({ top: 0, behavior: "smooth" });
    });
  }

  function toggleFavorite(sectionId: SectionId) {
    const isFav = favorites.includes(sectionId);
    if (isFav) {
      setFavorites((prev) => prev.filter((k) => k !== sectionId));
      removeMenuFavorite(sectionId).catch(() => {
        setFavorites((prev) => (prev.includes(sectionId) ? prev : [...prev, sectionId]));
      });
    } else {
      setFavorites((prev) => [...prev, sectionId]);
      addMenuFavorite(sectionId).catch(() => {
        setFavorites((prev) => prev.filter((k) => k !== sectionId));
      });
    }
  }

  function handleNavigate(sectionId: SectionId) {
    const section = sections.find((entry) => entry.id === sectionId);
    if (!section) return;
    // Blindagem: se a página atual tem edições não salvas, confirma antes de sair.
    if (sectionId !== effectiveSection.id && navGuardRef.current && !navGuardRef.current()) return;
    setMobileMenuOpen(false);
    navigate(section.path);
    scrollToPageTop();
  }

  // Props reutilizadas pela <Sidebar /> desktop e pelo <SidebarNav /> do mobile drawer.
  const sidebarGroups: SidebarSectionGroup[] = groupedSections.map((group) => ({
    group: group.group,
    items: group.items.map((section) => ({
      id: section.id,
      label: section.label,
      icon: section.icon
    }))
  }));
  const sidebarBadges: Record<string, number> =
    pendingCountSessionCount > 0 ? { "inventory-counting": pendingCountSessionCount } : {};
  const mobileDrawerGroups = withFavoritesGroup(sidebarGroups, favorites);

  // Topbar: breadcrumb "Pateo da Luz / <grupo atual>". Sem search nem
  // seletor de periodo aqui — quando alguma tela precisar de periodo,
  // ela renderiza o pill dentro da propria toolbar (ex.: FaturamentoSalao).
  const topbarBreadcrumb = ["Pateo da Luz", activeGroup];

  // /design-system e dev-only e nao depende de auth. Renderiza antes das checagens
  // de sessao para permitir preview sem backend/login em desenvolvimento.
  if (isLocal && DesignSystem && location.pathname === "/design-system") {
    return (
      <SessionContext.Provider value={sessionContextValue}>
        <HideValuesProvider>
          <Suspense fallback={<div className="page-loading">Carregando DS...</div>}>
            <DesignSystem />
          </Suspense>
        </HideValuesProvider>
      </SessionContext.Provider>
    );
  }

  if (checkingSession) {
    return (
      <SessionContext.Provider value={sessionContextValue}>
        <HideValuesProvider>
          <LoginShell formTitle="Carregando sessão" formSubtitle={null} legal={null}>
            <p style={{ textAlign: "center", color: "var(--muted)", margin: 0 }}>Carregando sessão...</p>
          </LoginShell>
        </HideValuesProvider>
      </SessionContext.Provider>
    );
  }

  if (!user) {
    return (
      <SessionContext.Provider value={sessionContextValue}>
        <HideValuesProvider>
          <Login onLogin={setUser} />
        </HideValuesProvider>
      </SessionContext.Provider>
    );
  }

  if (user.mustChangePassword) {
    return (
      <SessionContext.Provider value={sessionContextValue}>
        <HideValuesProvider>
          <ForcedPasswordChange user={user} onChanged={setUser} />
        </HideValuesProvider>
      </SessionContext.Provider>
    );
  }

  const mobileHeaderNode = (
    <header className="mobile-app-header">
      <button type="button" aria-label="Abrir menu" onClick={() => setMobileMenuOpen(true)}>
        <Menu size={22} />
      </button>
      <strong>{activeLabel}</strong>
      <SinoDeAvisos total={centralDeAvisos.avisos.total} onClick={() => centralDeAvisos.abrirPainel()} />
    </header>
  );

  const drawerNode = (
    <AnimatePresence>
      {mobileMenuOpen && (
        <>
          <motion.button
            aria-label="Fechar menu"
            className="mobile-drawer-backdrop"
            type="button"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.2, ease: "easeOut" }}
            onClick={() => setMobileMenuOpen(false)}
          />
          <motion.aside
            className="mobile-drawer"
            initial={{ x: "-104%" }}
            animate={{ x: 0 }}
            exit={{ x: "-104%" }}
            // No PDV o menu abre na hora (operação de caixa não espera animação).
            transition={location.pathname.startsWith("/pdv") ? { duration: 0 } : { type: "spring", stiffness: 420, damping: 38, mass: 0.8 }}
          >
            <div className="mobile-drawer-header">
              <div className="ds-sidebar-brand">
                <div className="ds-sidebar-brand-logo-wrap">
                  <img
                    src={logoPath}
                    alt="Pateo da Luz"
                    onError={(event) => {
                      event.currentTarget.style.display = "none";
                    }}
                  />
                  <span className="ds-sidebar-brand-logo-fallback">PL</span>
                </div>
                <div className="ds-sidebar-brand-meta">
                  <strong className="ds-sidebar-brand-name">Pateo da Luz</strong>
                  <span className="ds-sidebar-brand-tag">Gestão eficiente</span>
                </div>
              </div>
              <button className="mobile-drawer-close" type="button" aria-label="Fechar menu" onClick={() => setMobileMenuOpen(false)}>
                <X size={21} />
              </button>
            </div>
            <div className="mobile-drawer-body">
              <SidebarNav
                groups={mobileDrawerGroups}
                activeId={effectiveSection.id}
                favorites={favorites}
                onNavigate={(id) => handleNavigate(id as SectionId)}
                onToggleFavorite={(id) => toggleFavorite(id as SectionId)}
                badges={sidebarBadges}
                novos={centralDeAvisos.novosNoMenu}
              />
              <div className="ds-sidebar-footer mobile-drawer-user">
                <div className="ds-sidebar-footer-meta">
                  <span className="ds-sidebar-footer-meta-name">{user.name}</span>
                  <small className="ds-sidebar-footer-meta-role">{user.role}</small>
                </div>
                <div className="ds-sidebar-footer-actions">
                  <button
                    className="ds-sidebar-footer-button"
                    type="button"
                    aria-pressed={hideSensitiveValues}
                    onClick={toggleSensitiveValues}
                  >
                    {hideSensitiveValues ? "Mostrar valores" : "Ocultar valores"}
                  </button>
                  <button
                    className="ds-sidebar-footer-button ds-sidebar-footer-button-danger"
                    type="button"
                    onClick={() => {
                      if (navGuardRef.current && !navGuardRef.current()) return;
                      setMobileMenuOpen(false);
                      setUser(null);
                      logout();
                    }}
                  >
                    <LogOut size={16} />
                    Sair
                  </button>
                </div>
              </div>
            </div>
          </motion.aside>
        </>
      )}
    </AnimatePresence>
  );

  const sidebarNode = (
    <Sidebar
      groups={sidebarGroups}
      activeId={effectiveSection.id}
      user={{ name: user.name, role: user.role }}
      favorites={favorites}
      onNavigate={(id) => handleNavigate(id as SectionId)}
      onToggleFavorite={(id) => toggleFavorite(id as SectionId)}
      badges={sidebarBadges}
      novos={centralDeAvisos.novosNoMenu}
      hideValues={hideSensitiveValues}
      onToggleValues={toggleSensitiveValues}
      onLogout={() => {
        if (navGuardRef.current && !navGuardRef.current()) return;
        setUser(null);
        logout();
      }}
      showDevBadge={isLocal}
      logoPath={logoPath}
      collapsed={sidebarCollapsed}
      onToggleCollapse={toggleSidebarCollapsed}
    />
  );

  return (
    <NavigationGuardContext.Provider value={navGuardRef}>
    <SessionContext.Provider value={sessionContextValue}>
      <HideValuesProvider>
        <MockUserBadge />
        {!mockMode && (
          <IdleSessionGuard timeoutMinutes={user.inactivityTimeoutMinutes} onExpired={() => setUser(null)} onWarningChange={setAvisoDeInatividade} />
        )}
        <AvisosNaTela central={centralDeAvisos} suspenso={avisoDeInatividade} />
        <AppShell
          ref={contentRef}
          mobileHeader={mobileHeaderNode}
          drawer={drawerNode}
          sidebar={sidebarNode}
          sidebarCollapsed={sidebarCollapsed}
          topbar={(
            <Topbar
              breadcrumb={topbarBreadcrumb}
              hideValues={hideSensitiveValues}
              onToggleValues={toggleSensitiveValues}
              extras={<Saudacao nome={user.name} />}
              ferramentas={<SinoDeAvisos total={centralDeAvisos.avisos.total} onClick={() => centralDeAvisos.abrirPainel()} className="ds-topbar-icon-pill" />}
            />
          )}
        >
          {/* Tela inicial de cada um: nem todo usuário tem acesso ao Dashboard. */}
          {location.pathname === fallbackSection.path && <Saudacao nome={user.name} variante="faixa" />}

          {!(effectiveSection as SectionDefinition).hidePageHeader && !(effectiveSection as SectionDefinition).hidePageHeaderPaths?.includes(location.pathname) && (
            <PageHeader title={activeLabel} description={(effectiveSection as SectionDefinition).description} />
          )}

          {deniedSectionLabel && (
            <Alert tone="warning" className="app-access-denied">
              Você não tem permissão para acessar <strong>{deniedSectionLabel}</strong>, por isso foi redirecionado
              para {activeLabel}. Peça liberação desse módulo ao administrador em Configurações → Usuários.
              <button type="button" className="app-access-denied-close" onClick={() => setDeniedSectionLabel(null)} aria-label="Fechar aviso">
                <X size={15} />
              </button>
            </Alert>
          )}

          <Suspense fallback={<div className="page-loading">Carregando módulo...</div>}>
            <ContentErrorBoundary>
            <Routes>
              <Route path="/" element={<Dashboard />} />
              <Route path="/dashboard" element={<Navigate to="/" replace />} />
              <Route path="/dados/importacoes" element={<ImportsHub activeTab={importsTab} onTabChange={setImportsTab} onNavigate={handleNavigate} />} />
              <Route path="/dados/importacoes/cadastros" element={<CatalogImports />} />
              <Route path="/dados/leitura-documentos" element={<DocIntake />} />
              <Route path="/compras" element={<Purchases user={user} />} />
              <Route path="/compras/nova" element={<Purchases user={user} />} />
              <Route path="/compras/:id/editar" element={<Purchases user={user} />} />
              <Route path="/compras/pedidos" element={<PurchaseOrders user={user} />} />
              <Route path="/financeiro/contas-a-pagar" element={<Payables user={user} />} />
              <Route path="/financeiro/contas-a-receber" element={<Receivables user={user} />} />
              <Route path="/financeiro/despesas-ifood" element={<IfoodExpenses />} />
              <Route path="/financeiro/cartoes" element={<Cards user={user} />} />
              <Route
                path="/financeiro/faturamento"
                element={(
                  <Revenue
                    user={user}
                    onOpenCash={(entryId) => {
                      setCashEntryId(entryId ?? null);
                      handleNavigate("cash");
                    }}
                  />
                )}
              />
              <Route path="/financeiro/faturamento-salao" element={<FaturamentoSalao user={user} />} />
              <Route path="/financeiro/analise-salao" element={<AnaliseSalao />} />
              <Route path="/financeiro/delivery" element={<Delivery />} />
              <Route path="/financeiro/delivery-ifood" element={<Navigate to="/financeiro/delivery?platform=ifood" replace />} />
              <Route path="/configuracoes/integracoes/delivery" element={<DeliverySettings />} />
              <Route path="/configuracoes/integracoes/ifood" element={<Navigate to="/configuracoes/integracoes/delivery?platform=ifood" replace />} />
              <Route
                path="/financeiro/caixa"
                element={(
                  <Cash
                    user={user}
                    entryId={cashEntryId}
                    onOpenRevenue={() => {
                      setCashEntryId(null);
                      handleNavigate("revenue");
                    }}
                  />
                )}
              />
              <Route path="/cmv/real" element={<CmvReal user={user} />} />
              <Route path="/cmv/metas" element={<CmvMetas />} />
              <Route path="/cmv/fechamento-mensal" element={<MonthlyClosurePanel user={user} />} />
              <Route path="/cmv/fechamento-mensal/:yearMonth" element={<MonthlyClosurePanel user={user} />} />
              <Route path="/cmv/fechamento-mensal-legado" element={<MonthlyClosing user={user} />} />
              <Route path="/estoque/visao-geral" element={<InventoryRouteView user={user} initialView="overview" onOpenProducts={() => handleNavigate("products")} onOpenPurchaseOrders={() => handleNavigate("purchase-orders")} />} />
              <Route path="/estoque/movimentacoes" element={<InventoryRouteView user={user} initialView="movements" onOpenProducts={() => handleNavigate("products")} onOpenPurchaseOrders={() => handleNavigate("purchase-orders")} />} />
              <Route path="/estoque/contagens" element={<InventoryRouteView user={user} initialView="counting" onOpenProducts={() => handleNavigate("products")} onOpenPurchaseOrders={() => handleNavigate("purchase-orders")} />} />
              <Route path="/estoque/contagens/:sessionId/lancar" element={<InventoryRouteView user={user} initialView="counting" onOpenProducts={() => handleNavigate("products")} onOpenPurchaseOrders={() => handleNavigate("purchase-orders")} />} />
              <Route path="/estoque/inventario" element={<InventoryRouteView user={user} initialView="inventory" onOpenProducts={() => handleNavigate("products")} onOpenPurchaseOrders={() => handleNavigate("purchase-orders")} />} />
              <Route path="/estoque/relatorios" element={<InventoryRouteView user={user} initialView="reports" onOpenProducts={() => handleNavigate("products")} onOpenPurchaseOrders={() => handleNavigate("purchase-orders")} />} />
              <Route path="/estoque/planejamento-compra" element={<PurchasePlanning />} />
              <Route path="/inventory/counts/:agendaId" element={<Navigate to="/estoque/contagens" replace />} />
              <Route path="/estoque/requisicoes" element={<Requisitions user={user} />} />
              <Route path="/estoque/conversoes" element={<ConversoesDeUnidade />} />
              <Route path="/estoque/desperdicio" element={<Desperdicio />} />
              <Route path="/cardapio/fichas-tecnicas" element={<FichasTecnicas />} />
              <Route path="/cardapio/radar-insumos" element={<RadarInsumos />} />
              <Route path="/cardapio/plaquinhas" element={<Plaquinhas />} />
              <Route path="/pdv" element={<InicioDoPdv />} />
              <Route path="/pdv/vender" element={<Pdv />} />
              <Route path="/pdv/turno" element={<TurnoDoCaixa />} />
              <Route path="/pdv/cadastros" element={<CadastrosDoPdv />} />
              <Route path="/pdv/fiscal" element={<FiscalDoPdv />} />
              <Route path="/pdv/relatorios" element={<RelatoriosDoPdv />} />
              <Route path="/calendario" element={<Calendario />} />
              <Route path="/calendario/lousa" element={<LousaDaEquipe />} />
              <Route path="/operacao/eventos" element={<PainelEventos />} />
              <Route path="/reservas/agenda" element={<AgendaReservas />} />
              <Route path="/reservas/nova" element={<NovaReserva />} />
              <Route path="/reservas/eventos" element={<Eventos />} />
              <Route path="/reservas/eventos/:id" element={<DetalheDoEvento />} />
              <Route path="/reservas/clientes" element={<Clientes />} />
              <Route path="/reservas/clientes/novo" element={<NovoCliente />} />
              <Route path="/reservas/clientes/:id" element={<FichaDoCliente />} />
              <Route path="/reservas/:id" element={<DetalheDaReserva />} />
              <Route path="/financeiro/dre" element={<DRE />} />
              <Route path="/financeiro/impostos" element={<TaxPayments user={user} />} />
              <Route path="/financeiro/ciclos-fornecedor" element={<SupplierCycles />} />
              <Route path="/financeiro/reembolsos" element={<Reimbursements />} />
              <Route path="/financeiro/parcelamentos" element={<Parcelamentos />} />
              <Route path="/operacao/coleta-oleo" element={<ColetaOleo />} />
              <Route path="/financeiro/planejamento" element={<Planejamento />} />
              <Route path="/estoque/produtos" element={<Products />} />
              <Route path="/estoque/produtos/novo" element={<ProductEditor />} />
              <Route path="/estoque/produtos/:id/editar" element={<ProductEditor />} />
              <Route path="/cadastros/fornecedores" element={<Suppliers />} />
              <Route path="/cadastros/empresas" element={<Companies />} />
              <Route path={ROTAS_RH.funcionarios} element={<Funcionarios />} />
              <Route path={ROTAS_RH.importarFicha} element={<ImportarFicha />} />
              <Route path={ROTAS_RH.escala} element={<Escala />} />
              <Route path={ROTAS_RH.gorjeta} element={<FolhaGorjeta />} />
              <Route path={ROTAS_RH.ferias} element={<Ferias />} />
              <Route path={ROTAS_RH.brindes} element={<Brindes />} />
              <Route path={ROTAS_RH.ocorrencias} element={<Ocorrencias />} />
              <Route path={ROTAS_RH.ponto} element={<Ponto />} />
              <Route path={ROTAS_RH.rescisoes} element={<Rescisoes />} />
              <Route path={ROTAS_RH.folha} element={<Folha key="lancamentos" secao="lancamentos" />} />
              <Route path={ROTAS_RH.vt} element={<Folha key="vt" secao="vt" />} />
              <Route path={ROTAS_RH.quinzena} element={<Folha key="quinzena" secao="quinzena" />} />
              <Route path={ROTAS_RH.decimoTerceiro} element={<Decimo13 />} />
              <Route path={ROTAS_RH.adiantamento} element={<Folha key="adiantamento" secao="adiantamento" />} />
              <Route path={ROTAS_RH.retorno} element={<ExtratoRh />} />
              <Route path={ROTAS_RH.extras} element={<Extras />} />
              <Route path={ROTAS_RH.fichas} element={<FichasCadastrais />} />
              <Route path={`${ROTAS_RH.fichas}/:id`} element={<FichasCadastrais />} />
              <Route path="/pessoal/*" element={<RedirecionaPessoal fallback={fallbackSection.path} />} />
              <Route path="/configuracoes/pagamentos" element={<PaymentMethods />} />
              <Route path="/configuracoes/cadastros-base" element={<MasterData />} />
              <Route path="/configuracoes/usuarios" element={<Users />} />
              <Route path="/configuracoes/auditoria" element={<Audit />} />
              <Route path="/configuracoes/notificacoes" element={<Notifications />} />
              <Route path="/configuracoes/comunicados" element={<Comunicados telas={sections.filter((tela) => tela.showInSidebar)} />} />
              <Route path="*" element={<Navigate to={fallbackSection.path} replace />} />
            </Routes>
            </ContentErrorBoundary>
          </Suspense>
        </AppShell>
      </HideValuesProvider>
    </SessionContext.Provider>
    </NavigationGuardContext.Provider>
  );
}
