const INICIO_DA_MANHA = 5;
const INICIO_DA_TARDE = 12;
const INICIO_DA_NOITE = 18;

export type SaudacaoDoDia = "Bom dia" | "Boa tarde" | "Boa noite";

/** Pelo relógio do aparelho de quem está usando. */
export function saudacaoDoHorario(agora: Date): SaudacaoDoDia {
  const hora = agora.getHours();
  if (hora >= INICIO_DA_MANHA && hora < INICIO_DA_TARDE) return "Bom dia";
  if (hora >= INICIO_DA_TARDE && hora < INICIO_DA_NOITE) return "Boa tarde";
  return "Boa noite";
}

/** Só capitaliza quando o cadastro veio todo em maiúsculas ou minúsculas. */
export function primeiroNome(nomeCompleto: string): string {
  const [nome = ""] = nomeCompleto.trim().split(/\s+/);
  const semGrafiaMista = nome === nome.toLocaleUpperCase("pt-BR") || nome === nome.toLocaleLowerCase("pt-BR");
  if (!semGrafiaMista) return nome;
  return nome.charAt(0).toLocaleUpperCase("pt-BR") + nome.slice(1).toLocaleLowerCase("pt-BR");
}
