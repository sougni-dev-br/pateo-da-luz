import { getCalendarGroups, getCalendarPeople, type CalendarNote, type CalendarVisibility } from "../../../api/client";
import { Alert, Button, Select } from "../../../design-system";
import { useLista } from "../cadastros/useLista";
import { SeletorDeMarcas } from "../SeletorDeMarcas";
import type { Formulario } from "./formulario";
import { EXPLICACAO_DE_QUEM_VE, NOME_DE_QUEM_VE } from "./quemVeRegras";

type Atuais = { grupos: CalendarNote["sharedGroups"]; pessoas: CalendarNote["sharedUsers"] };

export type QuemVeProps = {
  valor: Formulario; erro?: string; opcoes: CalendarVisibility[]; podeMudar: boolean;
  /** Pode montar a lista; sem isso, só lê com quem a anotação está. */
  podeEscolher: boolean;
  euId: string; atuais: Atuais;
  aoMudarTipo: (tipo: CalendarVisibility) => void;
  aoMudar: (campos: Partial<Formulario>) => void;
};

const DESATIVADO = "Usuário desativado";

export function QuemVe({ valor, erro, opcoes, podeMudar, podeEscolher, euId, atuais, aoMudarTipo, aoMudar }: QuemVeProps) {
  return (
    <div className="cal-quem">
      <Select label="Quem vê" value={valor.visibility} disabled={!podeMudar} options={opcoes.map((v) => ({ value: v, label: NOME_DE_QUEM_VE[v] }))}
        onChange={(e) => aoMudarTipo(e.target.value as CalendarVisibility)} />
      <p className="cal-nota">{EXPLICACAO_DE_QUEM_VE[valor.visibility]}</p>
      {valor.visibility === "GRUPO" && (podeEscolher
        ? <Destinatarios valor={valor} euId={euId} atuais={atuais} aoMudar={aoMudar} />
        : <p className="cal-nota">Grupo: {[...atuais.grupos.map((g) => g.name), ...atuais.pessoas.map((p) => p.name ?? DESATIVADO)].join(", ")}</p>)}
      {erro && valor.visibility === "GRUPO" && !valor.groupIds.length && !valor.userIds.length && <Alert tone="error" role="alert">{erro}</Alert>}
    </div>
  );
}

const buscar = () => Promise.all([getCalendarGroups(), getCalendarPeople()]).then(([g, p]) => [{ grupos: g.grupos, pessoas: p.pessoas }]);

function Destinatarios({ valor, euId, atuais, aoMudar }: Pick<QuemVeProps, "valor" | "euId" | "atuais" | "aoMudar">) {
  const { itens, falha, recarregar } = useLista(buscar);
  if (falha) return <Alert tone="error" role="alert">{falha} <Button type="button" variant="secondary" size="sm" onClick={recarregar}>Tentar de novo</Button></Alert>;
  if (!itens) return <p className="cal-carregando" role="status">Carregando grupos e pessoas…</p>;
  const [{ grupos, pessoas }] = itens;
  // Quem já estava na anotação continua na lista, mesmo desativado: dá para ver e retirar.
  const oferecidos = grupos.filter((g) => g.isActive || valor.groupIds.includes(g.id) || atuais.grupos.some((a) => a.id === g.id));
  const inativos = oferecidos.filter((g) => !g.isActive && valor.groupIds.includes(g.id));
  const conhecidas = new Set(pessoas.map((p) => p.id));
  const foraDaLista = atuais.pessoas.filter((p) => !conhecidas.has(p.id)).map((p) => ({ id: p.id, nome: p.name ? `${p.name} (desativado)` : DESATIVADO }));
  return (
    <>
      <SeletorDeMarcas legenda="Grupos" vazio="Nenhum grupo cadastrado. Marque pessoas abaixo ou peça um grupo a quem administra o Calendário."
        opcoes={oferecidos.map((g) => ({ id: g.id, nome: g.name }))} marcados={valor.groupIds} aoMudar={(groupIds) => aoMudar({ groupIds })} />
      {inativos.length > 0 && <p className="cal-nota">Grupo inativo não dá acesso a ninguém: {inativos.map((g) => g.name).join(", ")}.</p>}
      <SeletorDeMarcas legenda="Pessoas" vazio="Não há outras pessoas."
        opcoes={[...pessoas.filter((p) => p.id !== euId).map((p) => ({ id: p.id, nome: p.name })), ...foraDaLista]}
        marcados={valor.userIds} aoMudar={(userIds) => aoMudar({ userIds })} />
    </>
  );
}
