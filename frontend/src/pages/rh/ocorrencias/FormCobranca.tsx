// Ocorrência em R$: cobrança errada (cobrou a menos, esqueceu item) dividida entre pessoas.
// Cada parte vira uma cobrança errada da pessoa, descontada da gorjeta em parcelas com o teto
// do período — a mesma de Gorjeta → Vales → Cobranças erradas, onde se corrige e cancela.
import { useMemo, useState, type FormEvent } from "react";
import type { CicloOcorrencias, DadosCobrancaOcorrencia } from "../../../api/client";
import { Button, TextField, Textarea } from "../../../design-system";
import { diaBr, dividirIgual, lerValor, somaEmCentavos, valorParaCampo } from "./ocorrenciasTela";

type Props = {
  ciclo: CicloOcorrencias;
  dataInicial: string;
  ocupado: boolean;
  onSalvar: (dados: DadosCobrancaOcorrencia) => Promise<boolean>;
};

const brl = (centavos: number) => (centavos / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });

export function FormCobranca({ ciclo, dataInicial, ocupado, onSalvar }: Props) {
  const [data, setData] = useState(dataInicial);
  const [total, setTotal] = useState("");
  const [referencia, setReferencia] = useState("");
  const [descricao, setDescricao] = useState("");
  const [escolhidos, setEscolhidos] = useState<string[]>([]);
  const [partes, setPartes] = useState<Record<string, string>>({});
  const [erro, setErro] = useState<string | null>(null);

  // Só quem participa da gorjeta: é dela que a cobrança é descontada.
  const pessoas = useMemo(
    () => ciclo.funcionarios.filter((f) => f.participaGorjeta && (f.ativo || (f.saidaEm != null && f.saidaEm >= ciclo.ciclo.inicio))),
    [ciclo],
  );
  const valorTotal = lerValor(total);

  // Mudar o total ou quem divide refaz as partes iguais; depois cada uma pode ser ajustada.
  const redividir = (ids: string[], texto: string) => {
    const v = lerValor(texto);
    const iguais = v == null ? [] : dividirIgual(v, ids.length);
    setPartes(Object.fromEntries(ids.map((id, i) => [id, v == null ? "" : valorParaCampo(iguais[i])])));
  };
  const alternar = (id: string) => {
    const ids = escolhidos.includes(id) ? escolhidos.filter((x) => x !== id) : [...escolhidos, id];
    // Ordem da lista, para a sobra de centavos cair sempre nos mesmos.
    const ordenados = pessoas.map((p) => p.id).filter((x) => ids.includes(x));
    setEscolhidos(ordenados);
    redividir(ordenados, total);
  };
  const mudarTotal = (texto: string) => { setTotal(texto); redividir(escolhidos, texto); };

  const valores = escolhidos.map((id) => lerValor(partes[id] ?? ""));
  const soma = somaEmCentavos(valores.map((v) => v ?? 0));
  const diferenca = valorTotal == null ? 0 : Math.round(valorTotal * 100) - soma;
  const foraDoCiclo = data !== "" && (data < ciclo.ciclo.inicio || data > ciclo.ciclo.fim);
  const nomeDe = (id: string) => pessoas.find((p) => p.id === id)?.nome ?? "";

  const enviar = async (e: FormEvent) => {
    e.preventDefault();
    if (valorTotal == null) return setErro("Valor inválido: use um número maior que zero, com até 2 casas (ex.: 280 ou 93,34).");
    if (escolhidos.length === 0) return setErro("Escolha quem divide a cobrança.");
    if (valores.some((v) => v == null)) return setErro("Cada pessoa precisa de um valor maior que zero, com até 2 casas.");
    if (diferenca !== 0) return setErro(`As partes somam ${brl(soma)}, mas a cobrança é de ${brl(Math.round(valorTotal * 100))}.`);
    if (descricao.trim().length < 3) return setErro("Descreva o que foi cobrado errado.");
    setErro(null);
    const ok = await onSalvar({
      data, descricao: descricao.trim(), referencia: referencia.trim() || null, valorTotal,
      divisao: escolhidos.map((id, i) => ({ employeeId: id, valor: valores[i] as number })),
    });
    if (ok) { setTotal(""); setReferencia(""); setDescricao(""); setEscolhidos([]); setPartes({}); }
  };

  return (
    <form className="oc-form" onSubmit={(e) => void enviar(e)} noValidate aria-label="Registrar ocorrência em R$">
      <div className="oc-form-linha">
        <TextField label="Valor total (R$)" inputMode="decimal" value={total} onChange={(e) => mudarTotal(e.target.value)}
          placeholder="Ex.: 280,00" aria-invalid={total !== "" && valorTotal == null} containerClassName="oc-campo-valor" />
        <TextField label="Data" type="date" value={data} min={ciclo.ciclo.inicio} max={ciclo.ciclo.fim < ciclo.hoje ? ciclo.ciclo.fim : ciclo.hoje}
          onChange={(e) => setData(e.target.value)} containerClassName="oc-campo-data" />
        <TextField label="Mesa ou comanda (opcional)" value={referencia} maxLength={60} onChange={(e) => setReferencia(e.target.value)}
          placeholder="Ex.: mesa 12" containerClassName="oc-campo-tipo" />
      </div>

      <fieldset className="oc-divisao">
        <legend>Quem divide <span className="oc-sub-inline">· só aparece quem participa da gorjeta</span></legend>
        {pessoas.length === 0
          ? <p className="oc-sub">Ninguém participa da gorjeta neste ciclo.</p>
          : (
            <ul className="oc-divisao-pessoas">
              {pessoas.map((p) => {
                const marcado = escolhidos.includes(p.id);
                return (
                  <li key={p.id} className={marcado ? "oc-divisao-pessoa oc-divisao-pessoa--marcada" : "oc-divisao-pessoa"}>
                    <label className="oc-divisao-nome">
                      <input type="checkbox" checked={marcado} onChange={() => alternar(p.id)} />
                      {p.apelido ? `${p.nome} (${p.apelido})` : p.nome}
                    </label>
                    {marcado && (
                      <input className="ds-text-field-input oc-divisao-valor" inputMode="decimal" aria-label={`Parte de ${p.nome} (R$)`}
                        value={partes[p.id] ?? ""} aria-invalid={lerValor(partes[p.id] ?? "") == null}
                        onChange={(e) => setPartes((atual) => ({ ...atual, [p.id]: e.target.value }))} />
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        {escolhidos.length > 0 && valorTotal != null && (
          <div className={diferenca === 0 ? "oc-divisao-soma" : "oc-divisao-soma oc-divisao-soma--erro"} aria-live="polite">
            <span>
              {diferenca === 0
                ? `${brl(soma)} dividido entre ${escolhidos.length} ${escolhidos.length === 1 ? "pessoa" : "pessoas"}${escolhidos.length > 1 ? ` (${escolhidos.map(nomeDe).join(", ")})` : ""}.`
                : `As partes somam ${brl(soma)}: ${diferenca > 0 ? `faltam ${brl(diferenca)}` : `passam ${brl(-diferenca)}`}.`}
            </span>
            {diferenca !== 0 && <Button type="button" size="sm" variant="secondary" onClick={() => redividir(escolhidos, total)}>Dividir igual</Button>}
          </div>
        )}
      </fieldset>

      <Textarea label="O que foi cobrado errado" value={descricao} maxLength={160} rows={2}
        onChange={(e) => setDescricao(e.target.value)} placeholder="Ex.: erros de cobrança do salão no mês" />
      {foraDoCiclo && <p className="oc-aviso">A data {diaBr(data)} é de outro ciclo: a cobrança não aparece nesta lista.</p>}
      <p className="oc-sub">
        Desconta da gorjeta em parcelas, até o teto do período (padrão: 30% da gorjeta da pessoa); o que passar fica para o mês seguinte.
        O valor volta para a casa, não para os colegas. Corrigir ou cancelar: Apuração de gorjeta → Vales → Cobranças erradas.
      </p>
      {erro && <p className="oc-erro" role="alert">{erro}</p>}
      <div className="oc-form-acoes">
        <Button type="submit" disabled={ocupado}>{ocupado ? "Gravando…" : "Registrar cobrança"}</Button>
      </div>
    </form>
  );
}
