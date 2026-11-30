// Troca o regime de escala de quem ainda está em 6×1 para 5×2 (fim da 6×1, EC 141/2026), com
// linha no histórico do cadastro vigente desde 01/12/2026 (início da 5×2 no Pateo).
//   Simular:  TZ=UTC npx tsx src/ajuste-regime-5x2.ts
//   Gravar:   TZ=UTC npx tsx src/ajuste-regime-5x2.ts --gravar
import "dotenv/config";
import { prisma } from "./config/database.js";
import { trocarRegimePara5x2 } from "./modules/payroll/regime-5x2-lote.js";

const gravar = process.argv.includes("--gravar");
// Só o servidor do banco (sem usuário nem senha), para conferir onde vai gravar.
const servidor = (() => { try { return new URL(process.env.DATABASE_URL ?? "").host || "(sem DATABASE_URL)"; } catch { return "(DATABASE_URL ilegível)"; } })();
console.log(`Banco: ${servidor}`);
trocarRegimePara5x2(prisma, { gravar })
  .then((lista) => {
    console.log(`${gravar ? "Trocados" : "Simulação — trocaria"}: ${lista.length} pessoa(s) de 6×1 para 5×2.`);
    for (const p of lista) console.log(` - ${p.nome}`);
  })
  .catch((e) => { console.error("Erro:", e instanceof Error ? e.message : e); process.exitCode = 1; })
  .finally(() => prisma.$disconnect());
