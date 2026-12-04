// Corrige o "vale desde" da troca para 5×2 (lote de 30/11/2026) de 16/12/2026 para 01/12/2026.
//   Simular:  TZ=UTC npx tsx src/ajuste-vigencia-5x2.ts
//   Gravar:   TZ=UTC npx tsx src/ajuste-vigencia-5x2.ts --gravar
import "dotenv/config";
import { prisma } from "./config/database.js";
import { corrigirVigencia5x2 } from "./modules/payroll/regime-5x2-vigencia.js";

const gravar = process.argv.includes("--gravar");
const servidor = (() => { try { return new URL(process.env.DATABASE_URL ?? "").host || "(sem DATABASE_URL)"; } catch { return "(DATABASE_URL ilegível)"; } })();
console.log(`Banco: ${servidor}`);
corrigirVigencia5x2(prisma, { gravar })
  .then((n) => console.log(`${gravar ? "Corrigidas" : "Simulação — corrigiria"}: ${n} linha(s) do histórico de 16/12/2026 para 01/12/2026.`))
  .catch((e) => { console.error("Erro:", e instanceof Error ? e.message : e); process.exitCode = 1; })
  .finally(() => prisma.$disconnect());
