import { useEffect, useState } from "react";

import { novoClientId, pdv, type EstadoPdv, type Mapa, type MotivoPadrao, type Pedido, type TipoDeMotivo } from "../../api/pdv";
import { Dialog } from "../../components/ui/Dialog";
import { Alert, Button, TextField } from "../../design-system";
import { centavos, emTexto, percentualDe, reais } from "../../lib/dinheiro";
import { EscolhaDeMotivo, motivoCompleto, SEM_MOTIVO } from "./EscolhaDeMotivo";
import type { PedidoDeAutorizacao } from "./PinDeSupervisor";
import { tentar, useAcao } from "./useAcao";

export type Dialogo =
  | { tipo: "desconto" }
  | { tipo: "acrescimo" }
  | { tipo: "consumidor" }
  | { tipo: "mesa" }
  | { tipo: "juntar" }
  | { tipo: "item"; itemId: string; descricao: string }
  | { tipo: "cortesia"; itemId: string; descricao: string; valor: string }
  | { tipo: "observacao"; itemId: string; descricao: string; atual: string };

type Comum = {
  pedido: Pedido;
  aoFechar: () => void;
  aoAtualizar: (pedido: Pedido) => void;
  pedirAutorizacao: (pedido: PedidoDeAutorizacao) => void;
};

/** Valor do desconto que o backend vai aplicar, em centavos: mesma regra (só sobre os itens, até o subtotal). */
export function descontoPrevisto(subtotal: number, tipo: "PERCENTUAL" | "VALOR", valor: string) {
  const bruto = tipo === "PERCENTUAL" ? percentualDe(subtotal, valor.replace(",", ".")) : centavos(valor);
  return Number.isNaN(bruto) ? Number.NaN : Math.min(Math.max(bruto, 0), subtotal);
}

/** Só dígitos; CPF com 11 e CNPJ com 14. A validação dos dígitos verificadores é do backend. */
export const somenteDigitos = (texto: string) => texto.replace(/\D/g, "");

export function DialogosDaConta({ dialogo, configuracao, motivos = [], ...comum }: Comum & { dialogo: Dialogo | null; configuracao: EstadoPdv["configuracao"]; motivos?: MotivoPadrao[] }) {
  const doTipo = (tipo: TipoDeMotivo) => motivos.filter((m) => m.tipo === tipo);
  return (
    <>
      <DialogoDesconto aberto={dialogo?.tipo === "desconto"} configuracao={configuracao} motivos={doTipo("DESCONTO")} {...comum} />
      <DialogoCortesia dialogo={dialogo?.tipo === "cortesia" ? dialogo : null} configuracao={configuracao} motivos={doTipo("CORTESIA")} {...comum} />
      <DialogoAcrescimo aberto={dialogo?.tipo === "acrescimo"} {...comum} />
      <DialogoConsumidor aberto={dialogo?.tipo === "consumidor"} {...comum} />
      <DialogoObservacao dialogo={dialogo?.tipo === "observacao" ? dialogo : null} {...comum} />
      <DialogoDestino dialogo={dialogo && ["mesa", "juntar", "item"].includes(dialogo.tipo) ? dialogo : null} {...comum} />
    </>
  );
}

function DialogoDesconto({ aberto, configuracao, motivos, pedido, aoFechar, aoAtualizar, pedirAutorizacao }: Comum & { aberto: boolean; configuracao: EstadoPdv["configuracao"]; motivos: MotivoPadrao[] }) {
  const [tipo, setTipo] = useState<"PERCENTUAL" | "VALOR">("PERCENTUAL");
  const [valor, setValor] = useState("");
  const [escolhido, setEscolhido] = useState(SEM_MOTIVO);
  const [clientId, setClientId] = useState(novoClientId);
  const { ocupado, erro, setErro, rodar } = useAcao();
  useEffect(() => { if (aberto) { setValor(""); setEscolhido(SEM_MOTIVO); setErro(null); setClientId(novoClientId()); } }, [aberto, setErro]);

  // O desconto vale sobre o que não é cortesia.
  const subtotal = centavos(pedido.totais.subtotal) - centavos(pedido.totais.cortesia ?? "0");
  const previsto = valor ? descontoPrevisto(subtotal, tipo, valor) : 0;
  const limite = centavos(configuracao.descontoMaximoSemSupervisor);
  // O limite é da conta: as cortesias já dadas contam junto.
  const precisaPin = previsto > 0 && previsto + centavos(pedido.totais.cortesia ?? "0") > limite;

  function aplicar() {
    if (Number.isNaN(previsto) || previsto <= 0) return setErro("Informe o desconto, por exemplo 10 (%) ou 15,00 (R$).");
    if (tipo === "PERCENTUAL" && Number(valor.replace(",", ".")) > 100) return setErro("O percentual vai até 100.");
    if (!motivoCompleto(motivos, escolhido)) return setErro(motivos.length > 0 ? "Escolha o motivo do desconto." : "Informe o motivo do desconto.");
    const motivo = escolhido.complemento.trim();
    const padrao = motivos.find((m) => m.id === escolhido.motivoId);
    const extra: [string?] = padrao ? [padrao.id] : [];
    const valorEnviado = tipo === "PERCENTUAL" ? valor.replace(",", ".") : emTexto(centavos(valor));
    if (!precisaPin) {
      void rodar(async () => { aoAtualizar(await pdv.desconto(clientId, pedido.id, tipo, valorEnviado, motivo, undefined, padrao?.id)); aoFechar(); });
      return;
    }
    aoFechar();
    pedirAutorizacao({
      titulo: "Autorizar desconto",
      resumo: `Desconto de ${reais(previsto)} (acima de ${reais(limite)} sem supervisor). Motivo: ${[padrao?.nome, motivo].filter(Boolean).join(": ")}.`,
      executar: (autorizacao) => tentar(async () => aoAtualizar(await pdv.desconto(clientId, pedido.id, tipo, valorEnviado, motivo, autorizacao, ...extra))),
    });
  }

  const remover = () => rodar(async () => { aoAtualizar(await pdv.desconto(clientId, pedido.id, null, undefined, "desconto retirado")); aoFechar(); });

  return (
    <Dialog open={aberto} onOpenChange={(a) => !a && aoFechar()} title="Desconto" description="Sobre os itens; a taxa de serviço é calculada antes do desconto." size="sm">
      <form className="pdv-form" onSubmit={(e) => { e.preventDefault(); aplicar(); }}>
        <fieldset className="pdv-segmentos">
          <legend>Tipo</legend>
          <label className={tipo === "PERCENTUAL" ? "ativo" : ""}><input type="radio" name="pdv-desc-tipo" checked={tipo === "PERCENTUAL"} onChange={() => setTipo("PERCENTUAL")} /> %</label>
          <label className={tipo === "VALOR" ? "ativo" : ""}><input type="radio" name="pdv-desc-tipo" checked={tipo === "VALOR"} onChange={() => setTipo("VALOR")} /> R$</label>
        </fieldset>
        <TextField label={tipo === "PERCENTUAL" ? "Percentual" : "Valor (R$)"} inputMode="decimal" value={valor} onChange={(e) => setValor(e.target.value)} autoFocus
          hint={previsto > 0 ? `Desconto de ${reais(previsto)}${precisaPin ? " · pede a senha do supervisor" : ""}` : `Subtotal dos itens: ${reais(subtotal)}`} />
        <EscolhaDeMotivo motivos={motivos} escolhido={escolhido} aoMudar={setEscolhido} nome="pdv-desc-motivo" exemplo="Ex.: cliente frequente" />
        {erro && <Alert tone="error">{erro}</Alert>}
        <div className="pdv-acoes">
          {pedido.descontoTipo && <Button type="button" variant="secondary" onClick={() => void remover()} disabled={ocupado}>Tirar o desconto</Button>}
          <Button type="submit" disabled={ocupado}>{precisaPin ? "Continuar com a senha" : "Aplicar"}</Button>
        </div>
      </form>
    </Dialog>
  );
}

function DialogoCortesia({ dialogo, configuracao, motivos, pedido, aoFechar, aoAtualizar, pedirAutorizacao }: Comum & { dialogo: Extract<Dialogo, { tipo: "cortesia" }> | null; configuracao: EstadoPdv["configuracao"]; motivos: MotivoPadrao[] }) {
  const [escolhido, setEscolhido] = useState(SEM_MOTIVO);
  const [clientId, setClientId] = useState(novoClientId);
  const { ocupado, erro, setErro, rodar } = useAcao();
  useEffect(() => { if (dialogo) { setEscolhido(SEM_MOTIVO); setErro(null); setClientId(novoClientId()); } }, [dialogo, setErro]);
  const precisaPin = dialogo ? centavos(pedido.totais.desconto) + centavos(dialogo.valor) > centavos(configuracao.descontoMaximoSemSupervisor) : false;

  function confirmar() {
    if (!dialogo) return;
    if (!motivoCompleto(motivos, escolhido)) return setErro(motivos.length > 0 ? "Escolha o motivo da cortesia." : "Informe o motivo da cortesia.");
    const padrao = motivos.find((m) => m.id === escolhido.motivoId);
    const motivo = { motivo: escolhido.complemento.trim() || undefined, motivoId: padrao?.id };
    const { itemId, descricao, valor } = dialogo;
    if (!precisaPin) {
      void rodar(async () => { aoAtualizar(await pdv.cortesia(clientId, itemId, true, motivo)); aoFechar(); });
      return;
    }
    aoFechar();
    pedirAutorizacao({
      titulo: "Autorizar cortesia",
      resumo: `${descricao} · ${reais(valor)} por conta da casa. Motivo: ${[padrao?.nome, motivo.motivo].filter(Boolean).join(": ")}.`,
      executar: (autorizacao) => tentar(async () => aoAtualizar(await pdv.cortesia(clientId, itemId, true, motivo, autorizacao))),
    });
  }

  return (
    <Dialog open={dialogo !== null} onOpenChange={(a) => !a && aoFechar()} title="Cortesia" description={dialogo ? `${dialogo.descricao} · ${reais(dialogo.valor)} sai por conta da casa.` : undefined} size="sm">
      <form className="pdv-form" onSubmit={(e) => { e.preventDefault(); confirmar(); }}>
        <EscolhaDeMotivo motivos={motivos} escolhido={escolhido} aoMudar={setEscolhido} nome="pdv-cortesia-motivo" />
        {erro && <Alert tone="error">{erro}</Alert>}
        <div className="pdv-acoes"><Button type="submit" disabled={ocupado}>{precisaPin ? "Continuar com a senha" : "Dar cortesia"}</Button></div>
      </form>
    </Dialog>
  );
}

function DialogoAcrescimo({ aberto, pedido, aoFechar, aoAtualizar }: Comum & { aberto: boolean }) {
  const [valor, setValor] = useState("");
  const [motivo, setMotivo] = useState("");
  const [clientId, setClientId] = useState(novoClientId);
  const { ocupado, erro, setErro, rodar } = useAcao();
  useEffect(() => { if (aberto) { setValor(""); setMotivo(""); setErro(null); setClientId(novoClientId()); } }, [aberto, setErro]);

  async function aplicar() {
    const c = centavos(valor || "0");
    if (Number.isNaN(c) || c < 0) return setErro("Informe o acréscimo em reais, por exemplo 5,00. Zero tira o acréscimo.");
    if (motivo.trim().length < 3) return setErro("Informe o motivo do acréscimo.");
    const ok = await rodar(async () => aoAtualizar(await pdv.acrescimo(clientId, pedido.id, emTexto(c), motivo.trim())));
    if (ok !== null) aoFechar();
  }

  return (
    <Dialog open={aberto} onOpenChange={(a) => !a && aoFechar()} title="Acréscimo" description={`Atual: ${reais(pedido.totais.acrescimo)}. O valor informado substitui o atual.`} size="sm">
      <form className="pdv-form" onSubmit={(e) => { e.preventDefault(); void aplicar(); }}>
        <TextField label="Valor (R$)" inputMode="decimal" value={valor} onChange={(e) => setValor(e.target.value)} autoFocus placeholder="0,00" />
        <TextField label="Motivo" value={motivo} maxLength={200} onChange={(e) => setMotivo(e.target.value)} placeholder="Ex.: rolha" />
        {erro && <Alert tone="error">{erro}</Alert>}
        <div className="pdv-acoes"><Button type="submit" disabled={ocupado}>Aplicar</Button></div>
      </form>
    </Dialog>
  );
}

function DialogoConsumidor({ aberto, pedido, aoFechar, aoAtualizar }: Comum & { aberto: boolean }) {
  const [documento, setDocumento] = useState("");
  const { ocupado, erro, setErro, rodar } = useAcao();
  // O documento informado não volta da API (só o final): o campo abre vazio e serve para trocar.
  useEffect(() => { if (aberto) { setDocumento(""); setErro(null); } }, [aberto, setErro]);
  const atual = pedido.consumidorFinal ? `${pedido.consumidorTipo} final ${pedido.consumidorFinal}` : null;

  async function salvar(valor: string | null) {
    const digitos = valor === null ? null : somenteDigitos(valor);
    if (digitos !== null && digitos.length !== 11 && digitos.length !== 14) return setErro("CPF tem 11 dígitos e CNPJ tem 14.");
    const ok = await rodar(async () => aoAtualizar(await pdv.consumidor(pedido.id, digitos)));
    if (ok !== null) aoFechar();
  }

  return (
    <Dialog open={aberto} onOpenChange={(a) => !a && aoFechar()} title="CPF ou CNPJ na nota" description="Opcional. Vai para a NFC-e quando ela for emitida." size="sm">
      <form className="pdv-form" onSubmit={(e) => { e.preventDefault(); void salvar(documento); }}>
        <TextField label="CPF ou CNPJ" inputMode="numeric" autoComplete="off" value={documento} maxLength={18} onChange={(e) => setDocumento(e.target.value)} autoFocus
          hint={atual ? `Na nota: ${atual}. Digite outro para trocar.` : undefined} />
        {erro && <Alert tone="error">{erro}</Alert>}
        <div className="pdv-acoes">
          {atual && <Button type="button" variant="secondary" onClick={() => void salvar(null)} disabled={ocupado}>Tirar</Button>}
          <Button type="submit" disabled={ocupado}>Salvar</Button>
        </div>
      </form>
    </Dialog>
  );
}

function DialogoObservacao({ dialogo, aoFechar, aoAtualizar }: Comum & { dialogo: Extract<Dialogo, { tipo: "observacao" }> | null }) {
  const [texto, setTexto] = useState("");
  const { ocupado, erro, rodar } = useAcao();
  useEffect(() => { if (dialogo) setTexto(dialogo.atual); }, [dialogo]);

  async function salvar() {
    if (!dialogo) return;
    const ok = await rodar(async () => aoAtualizar(await pdv.observacao(dialogo.itemId, texto.trim())));
    if (ok !== null) aoFechar();
  }

  return (
    <Dialog open={dialogo !== null} onOpenChange={(a) => !a && aoFechar()} title="Observação do item" description={dialogo?.descricao} size="sm">
      <form className="pdv-form" onSubmit={(e) => { e.preventDefault(); void salvar(); }}>
        <TextField label="Observação" value={texto} maxLength={140} onChange={(e) => setTexto(e.target.value)} autoFocus placeholder="Ex.: sem cebola" hint={`${texto.length}/140`} />
        {erro && <Alert tone="error">{erro}</Alert>}
        <div className="pdv-acoes"><Button type="submit" disabled={ocupado}>Salvar</Button></div>
      </form>
    </Dialog>
  );
}

const TITULO_DESTINO = { mesa: "Mudar de mesa", juntar: "Juntar com outra conta", item: "Transferir item" } as const;

/** Escolhe a mesa livre (mudar de mesa) ou a comanda aberta (juntar, transferir item). */
function DialogoDestino({ dialogo, pedido, aoFechar, aoAtualizar }: Comum & { dialogo: Dialogo | null }) {
  const [mapa, setMapa] = useState<Mapa | null>(null);
  const [destino, setDestino] = useState("");
  const [motivo, setMotivo] = useState("");
  const [clientId, setClientId] = useState(novoClientId);
  const { ocupado, erro, setErro, rodar } = useAcao();
  const tipo = dialogo?.tipo as "mesa" | "juntar" | "item" | undefined;

  useEffect(() => {
    if (!dialogo) return;
    setDestino(""); setMotivo(""); setErro(null); setMapa(null); setClientId(novoClientId());
    void rodar(async () => setMapa(await pdv.mapa()));
  }, [dialogo, rodar, setErro]);

  const cartoes = mapa?.cartoes ?? [];
  const idsDeCartao = new Set(cartoes.map((c) => c.id));
  const naMesa = new Set((mapa?.mesas ?? []).flatMap((m) => m.comandas.map((c) => c.id)));
  // A comanda que está numa mesa aparece uma vez só, com os dois números.
  const comandas = mapa ? [...mapa.mesas.flatMap((m) => m.comandas.map((c) => ({ ...c, rotulo: idsDeCartao.has(c.id) ? `Mesa ${m.numero} · Comanda ${c.numero}` : `Mesa ${m.numero}` }))), ...cartoes.filter((c) => !naMesa.has(c.id)).map((c) => ({ ...c, rotulo: `Comanda ${c.numero}` })), ...mapa.avulsas.map((c) => ({ ...c, rotulo: `Balcão · nº ${c.numero}` }))]
    .filter((c) => c.id !== pedido.comanda.id && c.pedidoId) : [];
  const opcoes = tipo === "mesa"
    // A comanda que paga a própria conta senta em mesa que já tem gente; a conta da mesa só vai para mesa livre.
    ? (mapa?.mesas ?? []).filter((m) => (pedido.comanda.cartao != null && mapa?.modos?.fichaNaMesa === "CONTA_PROPRIA" ? m.id !== pedido.comanda.mesa?.id : m.status === "LIVRE")).map((m) => ({ id: m.id, rotulo: `Mesa ${m.numero}${m.nome ? ` (${m.nome})` : ""}` }))
    : comandas.map((c) => ({ id: c.id, rotulo: `${c.rotulo} · ${reais(c.total)}` }));

  async function confirmar() {
    if (!destino) return setErro(tipo === "mesa" ? "Escolha a mesa." : tipo === "juntar" ? "Escolha a conta que vem para esta." : "Escolha a conta de destino.");
    if (motivo.trim().length < 3) return setErro("Informe o motivo.");
    const m = motivo.trim();
    const ok = await rodar(async () => {
      if (tipo === "mesa") aoAtualizar(await pdv.transferirMesa(clientId, pedido.comanda.id, destino, m));
      else if (tipo === "juntar") aoAtualizar(await pdv.juntar(clientId, pedido.comanda.id, destino, m));
      else if (dialogo?.tipo === "item") aoAtualizar(await pdv.transferirItem(clientId, dialogo.itemId, destino, m));
      return true;
    });
    if (ok) aoFechar();
  }

  const descricao = tipo === "juntar" ? "Os itens da conta escolhida vêm para esta; a outra comanda é fechada." : dialogo?.tipo === "item" ? dialogo.descricao : undefined;
  return (
    <Dialog open={dialogo !== null} onOpenChange={(a) => !a && aoFechar()} title={tipo ? TITULO_DESTINO[tipo] : ""} description={descricao} size="sm">
      <form className="pdv-form" onSubmit={(e) => { e.preventDefault(); void confirmar(); }}>
        {!mapa && !erro && <p className="pdv-muted">Carregando…</p>}
        {mapa && opcoes.length === 0 && <Alert tone="warning">{tipo === "mesa" ? "Nenhuma mesa livre agora." : "Não há outra conta aberta."}</Alert>}
        {opcoes.length > 0 && (
          <label className="pdv-campo">
            <span>{tipo === "mesa" ? "Mesa" : tipo === "juntar" ? "Trazer a conta" : "Conta de destino"}</span>
            <select value={destino} onChange={(e) => setDestino(e.target.value)} autoFocus>
              <option value="" disabled>Escolha</option>
              {opcoes.map((o) => <option key={o.id} value={o.id}>{o.rotulo}</option>)}
            </select>
          </label>
        )}
        <TextField label="Motivo" value={motivo} maxLength={200} onChange={(e) => setMotivo(e.target.value)} placeholder="Ex.: cliente pediu" />
        {erro && <Alert tone="error">{erro}</Alert>}
        <div className="pdv-acoes"><Button type="submit" disabled={ocupado || opcoes.length === 0}>Confirmar</Button></div>
      </form>
    </Dialog>
  );
}
