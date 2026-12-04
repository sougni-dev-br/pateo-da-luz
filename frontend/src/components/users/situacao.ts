import type { AppUser } from "../../api/client";

export type SituacaoKind = "inativo" | "bloqueado" | "conectado" | "nao-entrou" | "liberado";
// alerta: houve tentativa de entrada, ainda sem explicação, enquanto a pessoa está conectada.
export type Situacao = { kind: SituacaoKind; rotulo: string; frase: string; alerta?: string };

type Entrada = Pick<AppUser, "isActive" | "lockedUntil" | "activeSession" | "accessProblem">
  & Partial<Pick<AppUser, "role" | "mustChangePassword" | "temporaryPasswordExpiresAt">>;

const TENTATIVAS_ATE_BLOQUEAR = 5;
export const VALIDADE_DA_SENHA_TEMPORARIA = "72 horas";

export function isLocked(user: { lockedUntil?: string | null }, agora = Date.now()) {
  return Boolean(user.lockedUntil) && new Date(user.lockedUntil as string).getTime() > agora;
}

function hora(data: Date) {
  return data.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });
}

export function quando(iso: string, agora = Date.now()) {
  const data = new Date(iso);
  const hoje = new Date(agora);
  const ontem = new Date(hoje.getFullYear(), hoje.getMonth(), hoje.getDate() - 1);
  if (data.toDateString() === hoje.toDateString()) return `hoje às ${hora(data)}`;
  if (data.toDateString() === ontem.toDateString()) return `ontem às ${hora(data)}`;
  return `em ${data.toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit" })} às ${hora(data)}`;
}

function fraseDoProblema(user: Entrada, agora: number) {
  const problema = user.accessProblem!;
  const momento = quando(problema.lastAt, agora);
  if (problema.lastKind === "vencida") {
    return `Tentou entrar ${momento} com a senha temporária já vencida. Gere uma nova.`;
  }
  if (problema.lastKind === "sessao") {
    return `Foi barrado ${momento} porque já havia uma sessão aberta, e não entrou desde então.`;
  }
  if (problema.blockedTries > 0 || problema.wrongPasswords >= TENTATIVAS_ATE_BLOQUEAR) {
    return `Ficou bloqueado por senhas erradas (última tentativa ${momento}) e não entrou desde então. O bloqueio já venceu: pode tentar de novo.`;
  }
  if (problema.wrongPasswords > 0) {
    const tentativas = problema.wrongPasswords === 1 ? "1 tentativa" : `${problema.wrongPasswords} tentativas`;
    return `${tentativas} com senha errada, a última ${momento}, e não entrou desde então.`;
  }
  return `Foi barrado ${momento} porque já havia uma sessão aberta, e não entrou desde então.`;
}

// Pode ter sido a própria pessoa, depois de perder a sessão no navegador: o texto não afirma quem foi.
function alertaDeTentativa(user: Entrada, agora: number) {
  const problema = user.accessProblem;
  if (!problema) return undefined;
  const momento = quando(problema.lastAt, agora);
  const fato = problema.lastKind === "sessao"
    ? `Houve uma entrada com a senha certa ${momento}, barrada porque a sessão está aberta.`
    : `Houve tentativa de entrada sem sucesso, a última ${momento}.`;
  return `${fato} Se não foi a própria pessoa, redefina a senha.`;
}

export function situacaoDeAcesso(user: Entrada, agora = Date.now()): Situacao {
  if (!user.isActive) {
    return { kind: "inativo", rotulo: "Inativo", frase: "Não consegue entrar enquanto estiver inativo." };
  }
  if (isLocked(user, agora)) {
    const ate = hora(new Date(user.lockedUntil as string));
    return { kind: "bloqueado", rotulo: `Bloqueado até ${ate}`, frase: "Muitas senhas erradas. Desbloquear mantém a senha atual." };
  }
  if (user.activeSession) {
    return {
      kind: "conectado",
      rotulo: "Conectado agora",
      alerta: alertaDeTentativa(user, agora),
      // O Admin Geral pode forçar a entrada em outro aparelho; os demais, não.
      frase: `Última atividade ${quando(user.activeSession.lastActivityAt, agora)}. ${user.role === "ADMIN"
        ? "Para entrar em outro aparelho, precisa encerrar esta sessão na entrada."
        : "Enquanto estiver conectado, não entra em outro aparelho."}`,
    };
  }
  const prazo = user.temporaryPasswordExpiresAt;
  if (user.mustChangePassword && prazo && new Date(prazo).getTime() <= agora) {
    return { kind: "nao-entrou", rotulo: "Senha temporária vencida", frase: `Venceu ${quando(prazo, agora)}. Gere uma nova para a pessoa conseguir entrar.` };
  }
  if (user.accessProblem) {
    return { kind: "nao-entrou", rotulo: "Não conseguiu entrar", frase: fraseDoProblema(user, agora) };
  }
  return { kind: "liberado", rotulo: "Liberado", frase: "Nada impede a entrada." };
}

// Sem 0/O e 1/l/I: a senha costuma ser ditada ou copiada à mão.
const LETRAS = "ABCDEFGHJKMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz";
const DIGITOS = "23456789";

function sortear(limite: number) {
  // Descarta a sobra do intervalo para não favorecer os primeiros caracteres.
  const teto = Math.floor(0x1_0000_0000 / limite) * limite;
  const valor = new Uint32Array(1);
  do crypto.getRandomValues(valor); while (valor[0] >= teto);
  return valor[0] % limite;
}

export function senhaTemporaria() {
  const todos = LETRAS + DIGITOS;
  const caracteres = [
    LETRAS[sortear(LETRAS.length)],
    DIGITOS[sortear(DIGITOS.length)],
    ...Array.from({ length: 8 }, () => todos[sortear(todos.length)]),
  ];
  for (let i = caracteres.length - 1; i > 0; i -= 1) {
    const j = sortear(i + 1);
    [caracteres[i], caracteres[j]] = [caracteres[j], caracteres[i]];
  }
  return caracteres.join("");
}
