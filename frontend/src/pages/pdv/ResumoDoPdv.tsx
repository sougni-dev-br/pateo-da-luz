import { Pencil, Plus, Send } from "lucide-react";
import { useCallback, useEffect, useState, type FormEvent } from "react";

import { pdv, type ConfiguracaoDoResumo, type DestinatarioDoResumo, type StatusEnvio } from "../../api/pdv";
import { Alert, Button, EmptyState, Select, Switch, TextField } from "../../design-system";
import { centavos, emTexto } from "../../lib/dinheiro";
import { useAcao } from "./useAcao";

const CANAL = { AVISO: "Aviso no ERP", WHATSAPP: "WhatsApp", EMAIL: "E-mail" } as const;
export const ROTULO_ENVIO: Record<StatusEnvio, string> = {
  ENVIADO: "enviado", SIMULADO: "simulado (nada saiu do servidor)", FALHOU: "falhou", PULADO: "pulado",
};

/** "5511988887777" → "(11) 98888-7777". */
export const telefoneLegivel = (digitos: string) => {
  const local = digitos.replace(/^55/, "");
  return local.length >= 10 ? `(${local.slice(0, 2)}) ${local.slice(2, -4)}-${local.slice(-4)}` : digitos;
};

/** Cadastros › Resumo: quem recebe o resumo do turno e do dia, por qual canal, e o limite que vira alerta. */
export function ResumoDoPdv({ podeGerir }: { podeGerir: boolean }) {
  const [dados, setDados] = useState<ConfiguracaoDoResumo | null>(null);
  const [editando, setEditando] = useState<DestinatarioDoResumo | "novo" | null>(null);
  const [teste, setTeste] = useState<string | null>(null);
  const { ocupado, erro, rodar } = useAcao();

  const carregar = useCallback(() => rodar(async () => setDados(await pdv.configuracaoDoResumo())), [rodar]);
  useEffect(() => { if (podeGerir) void carregar(); }, [carregar, podeGerir]);

  if (!podeGerir) return <Alert tone="warning">Só quem administra os cadastros do PDV define quem recebe o resumo.</Alert>;

  const nomeDaPessoa = (id: string) => dados?.pessoas.find((p) => p.id === id)?.nome ?? "pessoa inativa";
  async function testar(d: DestinatarioDoResumo) {
    setTeste(null);
    const r = await rodar(() => pdv.testarDestinatario(d.id));
    if (r) setTeste(`Teste para ${d.nome}: ${ROTULO_ENVIO[r.status]}${r.erro ? ` · ${r.erro}` : ""}.`);
  }

  return (
    <div className="pdv-cad pdv-resumo-cad">
      <section className="pdv-cad">
        <div className="pdv-cad-topo">
          <h2>Quem recebe o resumo</h2>
          <Button size="sm" leadingIcon={<Plus size={14} aria-hidden />} onClick={() => setEditando("novo")}>Novo</Button>
        </div>
        <p className="pdv-muted">O resumo sai sozinho quando o turno fecha (todos os caixas conferidos) e, no fim do dia, o resumo do dia. Falha no envio não trava o fechamento: dá para reenviar na tela do turno.</p>
        {dados && !dados.whatsappReal && <Alert tone="info">WhatsApp em modo simulado neste servidor: o envio fica registrado, mas nenhuma mensagem sai.</Alert>}
        {editando && dados && (
          <FormDestinatario key={editando === "novo" ? "novo" : editando.id} registro={editando === "novo" ? null : editando} pessoas={dados.pessoas}
            aoFechar={() => setEditando(null)} aoSalvar={(novo) => { setDados(novo); setEditando(null); }} />
        )}
        {erro && <Alert tone="error">{erro}</Alert>}
        {teste && <Alert tone="info">{teste}</Alert>}
        {dados === null && !erro && <p className="pdv-muted">Carregando…</p>}
        {dados?.destinatarios.length === 0 && <EmptyState title="Ninguém recebe o resumo ainda" description="Sem destinatário, o envio fica registrado como pulado. Use “Novo” para cadastrar." />}
        {dados && dados.destinatarios.length > 0 && (
          <ul className="pdv-cad-lista">
            {dados.destinatarios.map((d) => (
              <li key={d.id} className={d.ativo ? "" : "pdv-inativo"}>
                <div>
                  <strong>{d.nome}</strong>
                  <small>
                    {CANAL[d.canal]} · {d.canal === "WHATSAPP" ? telefoneLegivel(d.destino) : nomeDaPessoa(d.destino)}
                    {" · "}{[d.recebeTurno && "turno", d.recebeDia && "dia"].filter(Boolean).join(" e ")}{d.ativo ? "" : " · inativo"}
                  </small>
                </div>
                <span className="pdv-acoes-linha">
                  <button type="button" className="pdv-icone" aria-label={`Enviar teste para ${d.nome}`} disabled={ocupado} onClick={() => void testar(d)}><Send size={15} aria-hidden /></button>
                  <button type="button" className="pdv-icone" aria-label={`Editar ${d.nome}`} onClick={() => setEditando(d)}><Pencil size={15} aria-hidden /></button>
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>
      {dados && <LimiteDeAlerta atual={dados.limiteAlertaDiferenca} aoSalvar={setDados} />}
    </div>
  );
}

function FormDestinatario({ registro, pessoas, aoFechar, aoSalvar }: {
  registro: DestinatarioDoResumo | null; pessoas: ConfiguracaoDoResumo["pessoas"]; aoFechar: () => void; aoSalvar: (dados: ConfiguracaoDoResumo) => void;
}) {
  const [f, setF] = useState({
    nome: registro?.nome ?? "", canal: (registro?.canal === "AVISO" ? "AVISO" : registro ? "WHATSAPP" : "AVISO") as "AVISO" | "WHATSAPP",
    telefone: registro?.canal === "WHATSAPP" ? telefoneLegivel(registro.destino) : "", pessoa: registro?.canal === "AVISO" ? registro.destino : "",
    turno: registro?.recebeTurno ?? true, dia: registro?.recebeDia ?? true, ativo: registro?.ativo ?? true,
  });
  const { ocupado, erro, setErro, rodar } = useAcao();
  async function salvar(e: FormEvent) {
    e.preventDefault();
    if (f.nome.trim().length < 2) return setErro("Informe o nome.");
    if (!f.turno && !f.dia) return setErro("Escolha ao menos um resumo: do turno ou do dia.");
    const destino = f.canal === "AVISO" ? f.pessoa : f.telefone;
    if (!destino) return setErro(f.canal === "AVISO" ? "Escolha a pessoa." : "Informe o telefone com DDD.");
    const novo = await rodar(() => pdv.salvarDestinatario(registro?.id ?? null, { nome: f.nome.trim(), canal: f.canal, destino, recebeTurno: f.turno, recebeDia: f.dia, ativo: f.ativo }));
    if (novo) aoSalvar(novo);
  }
  return (
    <form className="pdv-cartao pdv-form" onSubmit={salvar} aria-label={registro ? `Editar ${registro.nome}` : "Novo destinatário"}>
      <h3>{registro ? `Editar ${registro.nome}` : "Novo destinatário"}</h3>
      <TextField label="Nome" value={f.nome} maxLength={60} onChange={(e) => setF({ ...f, nome: e.target.value })} hint="Como aparece na lista, por exemplo “Gerência”." />
      <fieldset className="pdv-segmentos">
        <legend>Canal</legend>
        {(["AVISO", "WHATSAPP"] as const).map((c) => (
          <label key={c} className={f.canal === c ? "ativo" : ""}><input type="radio" name="pdv-canal-resumo" checked={f.canal === c} onChange={() => setF({ ...f, canal: c })} /> {CANAL[c]}</label>
        ))}
      </fieldset>
      {f.canal === "AVISO"
        ? <Select label="Pessoa do ERP" value={f.pessoa} placeholder="Escolha" options={pessoas.map((p) => ({ value: p.id, label: p.nome }))} onChange={(e) => setF({ ...f, pessoa: e.target.value })} />
        : <TextField label="Telefone (WhatsApp)" inputMode="tel" value={f.telefone} maxLength={20} placeholder="(11) 90000-0000" onChange={(e) => setF({ ...f, telefone: e.target.value })} />}
      <p className="pdv-muted">O e-mail entra quando a conta do provedor de e-mail do Pateo existir.</p>
      <label className="pdv-campo pdv-campo-linha"><Switch checked={f.turno} onChange={(turno) => setF({ ...f, turno })} label="Resumo de cada turno" /> <span>Resumo de cada turno</span></label>
      <label className="pdv-campo pdv-campo-linha"><Switch checked={f.dia} onChange={(dia) => setF({ ...f, dia })} label="Resumo do dia" /> <span>Resumo do dia</span></label>
      <label className="pdv-campo pdv-campo-linha"><Switch checked={f.ativo} onChange={(ativo) => setF({ ...f, ativo })} label="Ativo" /> <span>Ativo</span></label>
      {erro && <Alert tone="error">{erro}</Alert>}
      <div className="pdv-acoes">
        <Button type="button" variant="secondary" onClick={aoFechar}>Cancelar</Button>
        <Button type="submit" disabled={ocupado}>{ocupado ? "Salvando…" : "Salvar"}</Button>
      </div>
    </form>
  );
}

function LimiteDeAlerta({ atual, aoSalvar }: { atual: string; aoSalvar: (dados: ConfiguracaoDoResumo) => void }) {
  const [valor, setValor] = useState(atual.replace(".", ","));
  const [salvo, setSalvo] = useState(false);
  const { ocupado, erro, setErro, rodar } = useAcao();
  async function salvar(e: FormEvent) {
    e.preventDefault();
    setSalvo(false);
    const c = centavos(valor);
    if (Number.isNaN(c) || c < 0) return setErro("Informe um valor, por exemplo 5,00.");
    const novo = await rodar(() => pdv.salvarLimiteDeAlerta(emTexto(c)));
    if (novo) { setSalvo(true); aoSalvar(novo); }
  }
  return (
    <form className="pdv-cartao pdv-form" onSubmit={salvar} aria-labelledby="pdv-limite-titulo">
      <h3 id="pdv-limite-titulo">Alerta de diferença no caixa</h3>
      <TextField label="Diferença acima de (R$)" inputMode="decimal" value={valor} maxLength={12} onChange={(e) => setValor(e.target.value)}
        hint="Para mais ou para menos. Acima disto, o caixa aparece nos alertas do resumo." />
      {erro && <Alert tone="error">{erro}</Alert>}
      {salvo && <Alert tone="success">Limite salvo.</Alert>}
      <Button type="submit" disabled={ocupado}>Salvar limite</Button>
    </form>
  );
}
