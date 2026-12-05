import type { DestinoDoComunicado, NovoComunicado, PrioridadeDoAviso } from "../../api/avisos";
import type { UserRole } from "../../api/client";

export const LIMITE_DO_TITULO = 120;
export const LIMITE_DO_TEXTO = 2000;

export const PRIORIDADES: Array<{ valor: PrioridadeDoAviso; nome: string; efeito: string }> = [
  { valor: "NORMAL", nome: "Normal", efeito: "Aparece no sino." },
  { valor: "HIGHLIGHT", nome: "Destaque", efeito: "Sino e uma notificação breve na tela." },
  { valor: "CRITICAL", nome: "Crítico", efeito: "Abre uma janela no próximo acesso." }
];

export const NOME_DA_PRIORIDADE: Record<PrioridadeDoAviso, string> = {
  NORMAL: "Normal", HIGHLIGHT: "Destaque", CRITICAL: "Crítico"
};

export const PERFIS: Array<{ valor: UserRole; nome: string }> = [
  { valor: "ADMIN", nome: "Administrador geral" },
  { valor: "GESTAO_COMPLETA", nome: "Gestão completa" },
  { valor: "ESTOQUISTA", nome: "Estoque e compras" },
  { valor: "VISUALIZACAO", nome: "Somente consulta" }
];

export type Formulario = {
  titulo: string;
  texto: string;
  link: string;
  prioridade: PrioridadeDoAviso;
  destino: DestinoDoComunicado["tipo"];
  perfis: UserRole[];
  usuarios: string[];
  /** Dia no formato AAAA-MM-DD; vazio = sem validade. */
  validoAte: string;
};

export const FORMULARIO_VAZIO: Formulario = {
  titulo: "", texto: "", link: "", prioridade: "NORMAL", destino: "todos", perfis: [], usuarios: [], validoAte: ""
};

export const novaChaveDeEnvio = () => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;

/** Fim do dia escolhido, no fuso de quem publica. */
function fimDoDia(dia: string): Date {
  const [ano, mes, numero] = dia.split("-").map(Number);
  return new Date(ano, mes - 1, numero, 23, 59, 59);
}

export function problemaNoFormulario(form: Formulario, agora: Date = new Date()): string | null {
  if (!form.titulo.trim()) return "Informe o título.";
  if (!form.texto.trim()) return "Escreva o texto.";
  if (form.destino === "perfis" && form.perfis.length === 0) return "Escolha ao menos um perfil.";
  if (form.destino === "usuarios" && form.usuarios.length === 0) return "Escolha ao menos um usuário.";
  if (form.validoAte && fimDoDia(form.validoAte) <= agora) return "A validade precisa ser de hoje em diante.";
  return null;
}

function destinoDe(form: Formulario): DestinoDoComunicado {
  if (form.destino === "perfis") return { tipo: "perfis", perfis: form.perfis };
  if (form.destino === "usuarios") return { tipo: "usuarios", userIds: form.usuarios };
  return { tipo: "todos" };
}

export function montarComunicado(form: Formulario, chave: string): NovoComunicado {
  return {
    title: form.titulo.trim(),
    body: form.texto.trim(),
    link: form.link || null,
    priority: form.prioridade,
    destino: destinoDe(form),
    expiresAt: form.validoAte ? fimDoDia(form.validoAte).toISOString() : null,
    chave
  };
}

export function descricaoDoDestino(form: Formulario): string {
  if (form.destino === "todos") return "todos os usuários ativos";
  if (form.destino === "perfis") {
    return `os perfis ${PERFIS.filter((perfil) => form.perfis.includes(perfil.valor)).map((perfil) => perfil.nome).join(", ")}`;
  }
  return form.usuarios.length === 1 ? "1 usuário escolhido" : `${form.usuarios.length} usuários escolhidos`;
}
