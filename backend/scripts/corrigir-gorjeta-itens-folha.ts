// Registra no `details` dos itens de folha a gorjeta que já está dentro de `amount`, para o DRE e o
// Resultado completo deixarem de contá-la duas vezes (PR #420).
//
//   TZ=UTC npx tsx scripts/corrigir-gorjeta-itens-folha.ts [--ano=2026] [--aplicar [--producao]]
//
// Por padrão só SIMULA, numa transação READ ONLY: lista o que seria gravado e o que fica de fora (com
// o motivo). Só corrige com prova no banco: rescisão com a gorjeta do TRCT (apuração) e salário da
// lista de pagamento com o valor escrito na observação do lançamento. Nada de `amount`, status,
// pagamento ou vencimento é tocado: só a chave `gorjeta` (rescisão) ou `gorjetaLiquida` (salário)
// entra no JSON `details`.
//
// Com --aplicar: cada item numa transação própria, com a pessoa travada, refazendo o plano com o
// que está no banco naquele instante e deixando AuditLog. Rodar de novo não repete (o item que já
// tem a gorjeta no detalhe é pulado). Gravar em banco que não é local exige --producao, e em
// produção só com autorização do Eli.

import { PrismaClient } from "@prisma/client";
import { conferirDestino } from "../src/lib/destino-banco.js";
import { detalhesCorrigidos, planejarCorrecoesGorjeta, type ItemParaCorrigir } from "../src/modules/dre/dre-gorjeta-correcao.js";
import { travarFolhaDaPessoa } from "../src/modules/payroll/folha-trava.js";
import { auditLog } from "../src/modules/security/security-utils.js";

const args = process.argv.slice(2);
const ano = Number(args.find((a) => a.startsWith("--ano="))?.slice(6) ?? 2026);
if (!Number.isInteger(ano)) throw new Error("--ano inválido.");
const { host, aplicar } = conferirDestino(args, process.env.DATABASE_URL);
console.log(`Banco de destino: ${host}${aplicar ? " (GRAVANDO)" : " (simulação)"} · competência ${ano}`);
if (process.env.TZ !== "UTC") console.warn("Aviso: rode com TZ=UTC.");

const prisma = new PrismaClient();
const reais = (n: number) => n.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });

type Linha = {
  id: string; employeeId: string; type: string; competenceMonth: number; amount: unknown; details: unknown; notes: string | null; reciboGorjeta: unknown;
};

// Candidatos: salário e rescisão do ano, não apagados nem cancelados, com o recibo da apuração do mês
// (só a rescisão usa). O planejador decide o que tem prova.
const SQL_CANDIDATOS = (db: Pick<PrismaClient, "$queryRaw">) => db.$queryRaw<Linha[]>`
  SELECT p."id", p."employeeId", p."type"::text AS "type", p."competenceMonth", p."amount", p."details", p."notes",
         tp."rescisaoRecibo"->>'gorjeta' AS "reciboGorjeta"
  FROM "PayrollItem" p
  LEFT JOIN "TipPeriod" tper ON tper."competenceYear" = p."competenceYear" AND tper."competenceMonth" = p."competenceMonth"
  LEFT JOIN "TipParticipant" tp ON tp."periodId" = tper."id" AND tp."employeeId" = p."employeeId"
  WHERE p."deletedAt" IS NULL AND p."status"::text <> 'CANCELED'
    AND p."competenceYear" = ${ano} AND p."type"::text IN ('SALARIO', 'RESCISAO')
  ORDER BY p."competenceMonth", p."type", p."id"
`;

const paraItem = (l: Linha): ItemParaCorrigir => ({
  id: l.id, type: l.type, amount: Number(l.amount), details: l.details, notes: l.notes,
  reciboGorjeta: l.reciboGorjeta == null ? null : Number(l.reciboGorjeta),
});

async function main() {
  // Simulação dentro de transação READ ONLY: o próprio Postgres recusa qualquer escrita.
  const linhas = aplicar
    ? await SQL_CANDIDATOS(prisma)
    : await prisma.$transaction(async (tx) => {
        await tx.$executeRaw`SET TRANSACTION READ ONLY`;
        return SQL_CANDIDATOS(tx);
      });
  const porId = new Map(linhas.map((l) => [l.id, l]));
  const { correcoes, ignorados } = planejarCorrecoesGorjeta(linhas.map(paraItem));

  const semProva = ignorados.filter((i) => i.motivo === "sem prova de gorjeta dentro do valor pago");
  const outros = ignorados.length - semProva.length;
  console.log(`\n${correcoes.length} item(ns) com prova de gorjeta dentro do valor pago:`);
  let total = 0;
  for (const c of correcoes) {
    const l = porId.get(c.id)!;
    total += c.valor;
    console.log(`  ${c.id.slice(0, 8)} · ${String(l.competenceMonth).padStart(2, "0")}/${ano} · ${l.type} · valor ${reais(Number(l.amount))} · ${c.chave} = ${reais(c.valor)} (${c.origem})`);
  }
  console.log(`  total que deixa de pesar em dobro em PESSOAL: ${reais(total)}`);
  console.log(`\n${semProva.length} item(ns) sem prova (ficam como estão, decidir com o Marcos): ${semProva.map((i) => i.id.slice(0, 8)).join(", ") || "—"}`);
  console.log(`${outros} item(ns) fora do plano por já terem gorjeta no detalhe, serem combinado ou outro motivo.`);

  if (!aplicar) {
    console.log("\nSimulação: nada foi gravado. Para gravar: --aplicar (banco local) ou --aplicar --producao (com autorização).");
    return;
  }

  let gravados = 0;
  for (const c of correcoes) {
    const l = porId.get(c.id)!;
    const feito = await prisma.$transaction(async (tx) => {
      await travarFolhaDaPessoa(tx, l.employeeId);
      // Refaz o plano com o item como está agora: se mudou, o plano pode já não valer.
      const [agora] = await tx.$queryRaw<Linha[]>`
        SELECT p."id", p."employeeId", p."type"::text AS "type", p."competenceMonth", p."amount", p."details", p."notes",
               tp."rescisaoRecibo"->>'gorjeta' AS "reciboGorjeta"
        FROM "PayrollItem" p
        LEFT JOIN "TipPeriod" tper ON tper."competenceYear" = p."competenceYear" AND tper."competenceMonth" = p."competenceMonth"
        LEFT JOIN "TipParticipant" tp ON tp."periodId" = tper."id" AND tp."employeeId" = p."employeeId"
        WHERE p."id" = ${c.id} AND p."deletedAt" IS NULL
      `;
      if (!agora) return null;
      const refeito = planejarCorrecoesGorjeta([paraItem(agora)]).correcoes[0];
      if (!refeito) return null;
      const depois = detalhesCorrigidos(agora.details, refeito);
      await tx.$executeRaw`UPDATE "PayrollItem" SET "details" = ${JSON.stringify(depois)}::jsonb, "updatedAt" = NOW() WHERE "id" = ${c.id}`;
      await auditLog({
        userId: null, action: "CORRIGIR_GORJETA_ITEM_FOLHA", entity: "PayrollItem", entityId: c.id,
        previousValue: { [refeito.chave]: (agora.details as Record<string, unknown> | null)?.[refeito.chave] ?? null },
        newValue: { [refeito.chave]: refeito.valor, origem: refeito.origem },
      }, tx);
      return refeito;
    }, { timeout: 30_000 });
    if (feito) gravados++;
    else console.log(`  ⚠ ${c.id.slice(0, 8)}: mudou desde a simulação, nada foi gravado. Rode de novo.`);
  }
  console.log(`\nGravados: ${gravados} de ${correcoes.length}.`);
}

main().catch((e) => { console.error(e); process.exitCode = 1; }).finally(() => prisma.$disconnect());
