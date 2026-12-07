import path from "node:path";
import { pathToFileURL } from "node:url";
import { beforeAll, describe, expect, test } from "vitest";
import { agileSyncPayloadSchema } from "../agile-sync.types.js";

// Contrato entre o agente da PDVTOUCH (agent-pdv/, JS sem dependencias) e o backend.
// O backend trata `modo_venda` ausente como "mesa": um agente que nao mande a coluna
// faria viagem/balcao/delivery entrarem no Salao (a dupla contagem de abril/maio de 2026).
// Este teste quebra se alguem voltar a versionar um agente que nao envia `modo_venda`.

type Parser = (texto: string) => Array<Record<string, unknown>>;
let parseFaturamento: Parser;
let parseMeiosPagamento: Parser;
let parseProdutos: Parser;

beforeAll(async () => {
  // Import por URL montada em tempo de execucao: o agente e JS puro, fora do tsconfig do backend.
  const arquivo = path.resolve(__dirname, "../../../../../../agent-pdv/src/csv-parser.js");
  const mod = await import(pathToFileURL(arquivo).href);
  ({ parseFaturamento, parseMeiosPagamento, parseProdutos } = mod);
});

const linhas = (...l: string[]) => l.join("\r\n");

// Exemplo ficticio no formato do AgileReport: ";" como separador, aspas, decimal com virgula.
const FATURAMENTO = linhas(
  '"modo_venda";"nrseqvenda";"dt_movimento";"turno";"situacao_da_venda";"nr_ticket";"qtd_pessoas";"vl_subtotal_itens";"vl_desconto";"vl_servico_inf";"vl_total";"DIA_DA_SEMANA";"hora";"func_cancelou";"motivo_cancelamento";"desconto"',
  '"mesa";"1001";"05/12/2026";"Almoço";"RECEBIDA";"77";"2";"100,00";"0,00";"10,00";"110,00";"Sexta";"12:40";"";"";""',
  '"viagem";"1002";"05/12/2026";"Jantar";"RECEBIDA";"78";"1";"50,00";"5,00";"0,00";"45,00";"Sexta";"20:15";"Operador Exemplo";"";"Cortesia"'
);
const MEIOS = linhas(
  '"modo_venda";"nrseqvenda";"nrseqpgto";"dt_movimento";"turno";"situacao_da_venda";"meio_pagamento";"vl_recebido"',
  '"mesa";"1001";"1";"05/12/2026";"Almoço";"RECEBIDA";"CRÉDITO";"110,00"',
  '"viagem";"1002";"2";"05/12/2026";"Jantar";"RECEBIDA";"PIX";"45,00"'
);
const PRODUTOS = linhas(
  '"modo_venda";"nrseqvenda";"nrseqitem";"dt_movimento";"turno";"situacao_da_venda";"cod_produto";"produto";"grupo_produto";"categoria_produto";"qtd";"vl_tot";"func_lancou";"func_cancelou";"motivo_cancelamento"',
  '"mesa";"1001";"1";"05/12/2026";"Almoço";"RECEBIDA";"10";"Prato exemplo";"Pratos";"Cozinha";"1";"100,00";"Garçom Exemplo";"";""'
);

describe("agent-pdv × backend — contrato do payload", () => {
  test("o que o agente monta passa no schema do backend, com modo_venda em todas as linhas", () => {
    const payload = agileSyncPayloadSchema.parse({
      periodoInicio: "2026-12-05",
      periodoFim: "2026-12-05",
      vendas: parseFaturamento(FATURAMENTO),
      pagamentos: parseMeiosPagamento(MEIOS),
      itens: parseProdutos(PRODUTOS)
    });

    expect(payload.vendas.map((v) => v.modo_venda)).toEqual(["mesa", "viagem"]);
    expect(payload.pagamentos.map((p) => p.modo_venda)).toEqual(["mesa", "viagem"]);
    expect(payload.itens.map((i) => i.modo_venda)).toEqual(["mesa"]);
    expect(payload.vendas[0]).toMatchObject({ dt_movimento: "2026-12-05", vl_total: 110, hora: "12:40" });
    expect(payload.vendas[1]).toMatchObject({ func_cancelou: "Operador Exemplo", desconto: "Cortesia" });
    expect(payload.itens[0]).toMatchObject({ func_lancou: "Garçom Exemplo", vl_tot: 100 });
  });

  test.each([
    ["faturamento", () => parseFaturamento(FATURAMENTO.replace('"modo_venda";', ""))],
    ["meios de pagamento", () => parseMeiosPagamento(MEIOS.replace('"modo_venda";', ""))],
    ["produtos", () => parseProdutos(PRODUTOS.replace('"modo_venda";', ""))]
  ])("CSV de %s sem a coluna modo_venda: o agente falha alto em vez de mandar tudo como mesa", (_nome, parse) => {
    expect(parse).toThrow(/modo_venda/);
  });

  test("colunas opcionais (hora, func_*, desconto) ausentes nao quebram: viram null", () => {
    const semOpcionais = linhas(
      '"modo_venda";"nrseqvenda";"dt_movimento";"turno";"situacao_da_venda";"nr_ticket";"qtd_pessoas";"vl_subtotal_itens";"vl_desconto";"vl_servico_inf";"vl_total";"DIA_DA_SEMANA"',
      '"mesa";"1001";"05/12/2026";"Almoço";"RECEBIDA";"77";"2";"100,00";"0,00";"10,00";"110,00";"Sexta"'
    );

    const [venda] = parseFaturamento(semOpcionais);

    expect(venda).toMatchObject({ hora: null, func_cancelou: null, desconto: null });
    expect(() => agileSyncPayloadSchema.parse({
      periodoInicio: "2026-12-05", periodoFim: "2026-12-05", vendas: [venda], pagamentos: [], itens: []
    })).not.toThrow();
  });
});
