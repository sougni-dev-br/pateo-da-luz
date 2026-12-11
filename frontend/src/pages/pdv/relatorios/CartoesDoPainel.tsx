// Os blocos do painel. Valor nulo é valor escondido (caixa aberto): aparece um traço, nunca zero.
import { ChevronRight } from "lucide-react";
import { type ReactNode, useId } from "react";

import { ROTULO_FORMA } from "../../../api/pdv";
import { type PainelDoPdv } from "../../../api/pdvRelatorios";
import { reais } from "../../../lib/dinheiro";
import { Aviso } from "../../../ui";

const SETOR = { BAR: "Bar", COZINHA: "Cozinha", OUTROS: "Outros" } as const;
export const dinheiro = (v: string | null) => (v === null ? "—" : reais(v));
export const plural = (n: number, um: string, varios: string) => `${n.toLocaleString("pt-BR")} ${n === 1 ? um : varios}`;

export function Cartao({ titulo, classe = "", aoDetalhar, children }: { titulo: string; classe?: string; aoDetalhar?: () => void; children: ReactNode }) {
  const id = useId();
  return (
    <section className={`sh-painel__cartao ${classe}`} aria-labelledby={id}>
      <div className="sh-painel__cab">
        <h2 id={id}>{titulo}</h2>
        {aoDetalhar && <button type="button" className="sh-painel__ver" aria-label={`Ver detalhe de ${titulo.toLowerCase()}`} onClick={aoDetalhar}>Detalhe<ChevronRight size={18} aria-hidden /></button>}
      </div>
      {children}
    </section>
  );
}

export const Linha = ({ rotulo, valor }: { rotulo: string; valor: string }) => (
  <div className="sh-painel__linha"><span>{rotulo}</span><strong>{valor}</strong></div>
);

/** A barra é só desenho: o número vai sempre escrito. */
export function Barra({ rotulo, valor, parte }: { rotulo: string; valor: string; parte: number | null }) {
  return (
    <div>
      <Linha rotulo={rotulo} valor={valor} />
      {parte !== null && <div className="sh-painel__barra" aria-hidden="true"><i style={{ width: `${Math.max(0, parte * 100)}%` }} /></div>}
    </div>
  );
}
export const parteDe = (valor: string | null, todos: Array<string | null>) => {
  const total = todos.reduce((s, v) => s + Number(v ?? 0), 0);
  return valor === null || total <= 0 ? null : Number(valor) / total;
};

function Faturamento({ vendas, aoDetalhar }: { vendas: PainelDoPdv["vendas"]; aoDetalhar?: () => void }) {
  const menos = (v: string) => (Number(v) > 0 ? `− ${reais(v)}` : reais(v));
  return (
    <Cartao titulo="Faturamento líquido" classe="sh-painel__heroi" aoDetalhar={aoDetalhar}>
      <p className="sh-painel__valor">{dinheiro(vendas.liquido)}</p>
      <div className="sh-painel__conta">
        <Linha rotulo="Bruto" valor={dinheiro(vendas.bruto)} />
        <Linha rotulo="Descontos" valor={menos(vendas.descontos.valor)} />
        <Linha rotulo="Cortesias" valor={menos(vendas.cortesias.valor)} />
        {Number(vendas.acrescimos.valor) > 0 && <Linha rotulo="Acréscimos" valor={`+ ${reais(vendas.acrescimos.valor)}`} />}
        <Linha rotulo="Taxa de serviço (à parte)" valor={dinheiro(vendas.taxaServico)} />
        <Linha rotulo="Total cobrado" valor={dinheiro(vendas.total)} />
      </div>
    </Cartao>
  );
}

function Movimento({ painel }: { painel: PainelDoPdv }) {
  const { contas, clientesInformados, ticketConta, ticketCliente } = painel;
  return (
    <div className="sh-painel__trio">
      <Cartao titulo="Contas"><p className="sh-painel__numero">{contas}</p><p className="sh-painel__nota">fechadas</p></Cartao>
      <Cartao titulo="Clientes">
        <p className="sh-painel__numero">{clientesInformados.pessoas}</p>
        <p className="sh-painel__nota">informados em {clientesInformados.contas} de {plural(contas, "conta", "contas")}</p>
      </Cartao>
      <Cartao titulo="Ticket médio">
        <p className="sh-painel__numero">{dinheiro(ticketConta)}</p>
        <p className="sh-painel__nota">por conta{ticketCliente !== null && ` · ${reais(ticketCliente)} por cliente`}</p>
      </Cartao>
    </div>
  );
}

function Setores({ setores }: { setores: PainelDoPdv["setores"] }) {
  const semSetor = setores.find((s) => s.setor === null);
  return (
    <Cartao titulo="Bar e Cozinha">
      {setores.length === 0 && <p className="sh-painel__nota">Nada vendido ainda.</p>}
      {setores.map((s) => (
        <Barra
          key={s.setor ?? "sem"} rotulo={s.setor ? SETOR[s.setor] : "Sem setor"}
          valor={s.valor === null ? plural(Number(s.unidades), "item", "itens") : reais(s.valor)}
          parte={parteDe(s.valor, setores.map((x) => x.valor))}
        />
      ))}
      {semSetor && semSetor.valor !== null && <Aviso tom="aviso" titulo={`${reais(semSetor.valor)} sem setor. Marque o setor no grupo do produto.`} />}
    </Cartao>
  );
}

function Formas({ painel, aoDetalhar }: { painel: PainelDoPdv; aoDetalhar?: () => void }) {
  const { formas, valoresOcultos } = painel;
  return (
    <Cartao titulo="Formas de pagamento" aoDetalhar={aoDetalhar}>
      {valoresOcultos && <p className="sh-painel__nota">Aparecem depois que o caixa for entregue.</p>}
      {!valoresOcultos && formas.length === 0 && <p className="sh-painel__nota">Nenhum pagamento ainda.</p>}
      {formas.map((f) => <Barra key={f.forma} rotulo={ROTULO_FORMA[f.forma]} valor={reais(f.valor)} parte={parteDe(f.valor, formas.map((x) => x.valor))} />)}
    </Cartao>
  );
}

export function Cancelamentos({ cancelamentos: c }: { cancelamentos: PainelDoPdv["cancelamentos"] }) {
  return (
      <Cartao titulo="Cancelamentos">
        <p className="sh-painel__numero">{reais(c.valor)}</p>
        <p className="sh-painel__nota">
          {plural(c.itens.linhas + c.perdas.linhas, "item", "itens")} · {c.contas === 0 ? "nenhuma conta inteira" : plural(c.contas, "conta inteira", "contas inteiras")}
        </p>
        <Linha rotulo={`Antes de ir para a produção (${c.itens.linhas})`} valor={reais(c.itens.valor)} />
        <Linha rotulo={`Perda, já tinha saído (${c.perdas.linhas})`} valor={reais(c.perdas.valor)} />
        {c.contasPagas.contas > 0 && <Linha rotulo={`Conta cancelada depois de paga (${c.contasPagas.contas})`} valor={reais(c.contasPagas.valor)} />}
      </Cartao>
  );
}

function Retirados({ painel }: { painel: PainelDoPdv }) {
  const { vendas } = painel;
  return (
    <>
      <Cancelamentos cancelamentos={painel.cancelamentos} />
      <Cartao titulo="Descontos">
        <p className="sh-painel__numero">{reais(vendas.descontos.valor)}</p>
        <p className="sh-painel__nota">em {plural(vendas.descontos.contas, "conta", "contas")}</p>
        <Linha rotulo={`Taxa de serviço retirada (${vendas.taxaRemovida.contas})`} valor={dinheiro(vendas.taxaRemovida.valor)} />
      </Cartao>
      <Cartao titulo="Cortesias">
        <p className="sh-painel__numero">{reais(vendas.cortesias.valor)}</p>
        <p className="sh-painel__nota">{plural(vendas.cortesias.itens, "item", "itens")} por conta da casa</p>
        <Linha rotulo="Taxa de serviço sobre eles" valor="não é cobrada" />
      </Cartao>
    </>
  );
}

const faltaOuSobra = (v: string) => `${Number(v) < 0 ? "faltou" : "sobrou"} ${reais(v.replace("-", ""))}`;

function Diferenca({ diferenca }: { diferenca: NonNullable<PainelDoPdv["diferencaDeCaixa"]> }) {
  return (
    <Cartao titulo="Diferença de caixa">
      {diferenca.caixas.length === 0 && <p className="sh-painel__nota">Nenhum caixa neste dia.</p>}
      {diferenca.caixas.map((c) => {
        const rotulo = `${c.turno}º turno · ${c.nome}`;
        const chave = `${c.dia}-${c.turno}-${c.nome}`;
        if (c.diferenca === null) return <Linha key={chave} rotulo={rotulo} valor="ainda não contado" />;
        if (c.formas.length === 0) return <Linha key={chave} rotulo={rotulo} valor="Conferiu certo" />;
        return c.formas.map((f) => <Linha key={`${chave}-${f.forma}`} rotulo={`${rotulo} · ${ROTULO_FORMA[f.forma]}`} valor={faltaOuSobra(f.diferenca)} />);
      })}
    </Cartao>
  );
}

function ha(desde: string) {
  const minutos = Math.max(0, Math.floor((Date.now() - Date.parse(desde)) / 60_000));
  return minutos < 60 ? `${minutos} min` : `${Math.floor(minutos / 60)} h ${minutos % 60} min`;
}

function EmAberto({ emAberto }: { emAberto: NonNullable<PainelDoPdv["emAberto"]> }) {
  return (
    <Cartao titulo="Em aberto agora">
      <p className="sh-painel__numero">{dinheiro(emAberto.valor)}</p>
      <p className="sh-painel__nota">{plural(emAberto.contas, "conta", "contas")} · fora dos totais acima</p>
      <Linha rotulo="Conta pedida" valor={String(emAberto.contaPedida)} />
      {emAberto.abertaDesde && <Linha rotulo="Aberta há mais tempo" valor={ha(emAberto.abertaDesde)} />}
    </Cartao>
  );
}

export function CartoesDoPainel({ painel, aoDetalhar }: { painel: PainelDoPdv; aoDetalhar?: () => void }) {
  return (
    <>
      {painel.valoresOcultos && (
        <Aviso tom="neutro" titulo="Valores de venda escondidos">Há caixa ainda aberto. Quem confere caixa já vê; os demais, depois que o caixa for entregue.</Aviso>
      )}
      <div className="sh-painel__topo"><Faturamento vendas={painel.vendas} aoDetalhar={aoDetalhar} /><Movimento painel={painel} /></div>
      <div className="sh-painel__grade">
        <Setores setores={painel.setores} />
        <Formas painel={painel} aoDetalhar={aoDetalhar} />
        <Retirados painel={painel} />
        {painel.diferencaDeCaixa && <Diferenca diferenca={painel.diferencaDeCaixa} />}
        {painel.emAberto && <EmAberto emAberto={painel.emAberto} />}
      </div>
    </>
  );
}
