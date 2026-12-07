import { Ban, Plus } from "lucide-react";
import { useCallback, useState } from "react";

import { createCalendarBoardAccess, getCalendarBoardAccesses, revokeCalendarBoardAccess, type CalendarBoardAccess } from "../../../api/client";
import { ConfirmDialog } from "../../../components/ui/ConfirmDialog";
import { Alert, Button, IconButton, TextField } from "../../../design-system";
import { useDialogoAcessivel } from "../../planejamento/useDialogoAcessivel";
import { mensagemDe } from "../anotacoes/formulario";
import type { Saida } from "../useRetidoAoVoltar";
import { DialogoDoCadastro } from "./DialogoDoCadastro";
import { LinkGerado } from "./LinkGerado";
import { useLista } from "./useLista";

const buscar = () => getCalendarBoardAccesses().then((r) => r.acessos);

const NO_FUSO = { timeZone: "America/Sao_Paulo" } as const;
const dia = (iso: string) => new Date(iso).toLocaleDateString("pt-BR", NO_FUSO);
const momento = (iso: string) => `${dia(iso)} às ${new Date(iso).toLocaleTimeString("pt-BR", { ...NO_FUSO, hour: "2-digit", minute: "2-digit" })}`;

function descricao(a: CalendarBoardAccess) {
  const situacao = a.situacao === "ativo" ? `Vale até ${dia(a.expiresAt)}`
    : a.situacao === "vencido" ? `Vencido em ${dia(a.expiresAt)}`
    : a.situacao === "sem-responsavel" ? "Parado: quem gerou o link foi desativado ou perdeu o acesso ao Modo Lousa"
    : `Revogado em ${dia(a.revokedAt ?? a.expiresAt)}`;
  return `${situacao} · ${a.lastSeenAt ? `último uso ${momento(a.lastSeenAt)}` : "nunca usado"}`;
}

/** Links de exibição da TV: gerar, ver o último uso e revogar. */
export function Acessos({ saida }: { saida: Saida }) {
  const { itens, falha, recarregar } = useLista(buscar);
  const [nome, setNome] = useState<string | null>(null);
  const [link, setLink] = useState<string | null>(null);
  const [revogando, setRevogando] = useState<CalendarBoardAccess | null>(null);
  const [recusa, setRecusa] = useState<string | null>(null);
  useDialogoAcessivel(nome !== null || link !== null);
  const desistir = useCallback(() => setRevogando(null), []);

  async function gerar() {
    const label = nome?.trim() ?? "";
    if (!label) throw new Error("Diga onde fica a TV.");
    const { codigo } = await createCalendarBoardAccess(label);
    // O código vai depois do "#": o navegador não o envia ao servidor nem o deixa em log de endereço.
    setLink(`${window.location.origin}/lousa#${codigo}`);
  }

  async function revogar(id: string) {
    setRevogando(null);
    setRecusa(null);
    try {
      await revokeCalendarBoardAccess(id);
      recarregar();
    } catch (x) {
      setRecusa(mensagemDe(x, "Não foi possível revogar."));
    }
  }

  return (
    <section aria-label="Lousa (TV)" className="cal-acessos">
      <p className="cal-nota">Cada TV usa um link próprio, só para olhar: não entra no sistema nem mostra valores ou folgas. Eventos de grupo aparecem com o nome cadastrado. O link vale 90 dias.</p>
      <Button size="sm" leadingIcon={<Plus size={16} />} onClick={() => setNome("")}>Novo acesso</Button>
      {falha && <Alert tone="error" role="alert">{falha} <Button variant="secondary" size="sm" onClick={recarregar}>Tentar de novo</Button></Alert>}
      {recusa && <Alert tone="error" role="alert">{recusa}</Alert>}
      {!itens && !falha && <p className="cal-carregando" role="status">Carregando…</p>}
      {itens?.length === 0 && <p className="cal-nota">Nenhum acesso gerado.</p>}
      <ul className="cal-cadastro">
        {itens?.map((a) => (
          <li key={a.id} className={a.situacao === "ativo" ? undefined : "cal-inativo"}>
            <span><strong>{a.label}</strong><small>{descricao(a)}</small></span>
            {(a.situacao === "ativo" || a.situacao === "sem-responsavel") && <IconButton label={`Revogar ${a.label}`} icon={<Ban size={16} />} onClick={() => setRevogando(a)} />}
          </li>
        ))}
      </ul>
      {nome !== null && (
        <DialogoDoCadastro saida={saida} sujo={nome !== ""} titulo="Novo acesso da lousa" gravar={gerar}
          aoGravar={() => { setNome(null); recarregar(); }} aoFechar={() => setNome(null)}>
          <TextField label="Onde fica a TV" value={nome} maxLength={60} onChange={(e) => setNome(e.target.value)} />
        </DialogoDoCadastro>
      )}
      {link && nome === null && <LinkGerado link={link} saida={saida} aoFechar={() => setLink(null)} />}
      <ConfirmDialog open={revogando !== null} tone="danger" title="Revogar acesso" confirmLabel="Revogar acesso"
        description={`A TV "${revogando?.label ?? ""}" deixa de mostrar a lousa. Não dá para desfazer: para voltar, gere um link novo.`}
        onConfirm={() => revogando && void revogar(revogando.id)} onCancel={desistir} />
    </section>
  );
}
