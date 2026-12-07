import { KeyRound } from "lucide-react";
import { useEffect, useState, type FormEvent } from "react";

import { pdv } from "../../api/pdv";
import { Alert, Button, TextField } from "../../design-system";
import "./pdv.css";
import { useAcao } from "./useAcao";

type Info = Awaited<ReturnType<typeof pdv.minhaSenha>>;

/**
 * A senha do PDV da própria pessoa: 6 dígitos, para se identificar no aparelho pareado e, para quem supervisiona,
 * para autorizar. Definida aqui, logado no ERP. A senha fica só nos campos e some depois de salvar.
 */
export function MinhaSenhaDoPdv() {
  const [info, setInfo] = useState<Info | null>(null);
  const [senha, setSenha] = useState("");
  const [confirmacao, setConfirmacao] = useState("");
  const [salva, setSalva] = useState(false);
  const { ocupado, erro, setErro, rodar } = useAcao();
  useEffect(() => { void rodar(async () => setInfo(await pdv.minhaSenha())); }, [rodar]);

  if (!info) return null;

  async function salvar(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setSalva(false);
    if (!/^\d{6}$/.test(senha)) return setErro("A senha do PDV tem 6 dígitos.");
    if (senha !== confirmacao) return setErro("A confirmação não bate com a senha.");
    const ok = await rodar(() => pdv.definirSenha(senha));
    setSenha(""); setConfirmacao("");
    if (ok !== null) { setSalva(true); await rodar(async () => setInfo(await pdv.minhaSenha())); }
  }

  const situacao = !info.cadastrada
    ? "Você ainda não tem senha do PDV. Sem ela, não entra no PDV dos aparelhos" + (info.podeSupervisionar ? " nem autoriza descontos e cancelamentos." : ".")
    : !info.ativa
      ? "Sua senha foi bloqueada pelo gestor. Peça para liberar."
      : `Definida${info.atualizadaEm ? ` em ${new Date(info.atualizadaEm).toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo" })}` : ""}. Digite uma nova para trocar.`;

  return (
    <form className="pdv-cartao pdv-form pdv-meu-pin" onSubmit={salvar} aria-labelledby="pdv-senha-titulo" autoComplete="off">
      <h2 id="pdv-senha-titulo"><KeyRound size={16} aria-hidden /> Minha senha do PDV</h2>
      <p className="pdv-muted">{situacao}</p>
      <div className="pdv-linha-campos">
        <TextField label="Nova senha (6 dígitos)" type="password" inputMode="numeric" maxLength={6} autoComplete="new-password" value={senha} onChange={(e) => setSenha(e.target.value.replace(/\D/g, ""))} />
        <TextField label="Repita a senha" type="password" inputMode="numeric" maxLength={6} autoComplete="new-password" value={confirmacao} onChange={(e) => setConfirmacao(e.target.value.replace(/\D/g, ""))} />
      </div>
      <p className="pdv-muted">Evite números repetidos, sequências e datas.</p>
      {erro && <Alert tone="error">{erro}</Alert>}
      {salva && <Alert tone="success">Senha do PDV salva.</Alert>}
      <Button type="submit" disabled={ocupado || (info.cadastrada && !info.ativa)}>Salvar senha</Button>
    </form>
  );
}
