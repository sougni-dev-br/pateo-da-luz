// Turnos da 5×2 no Pateo: quem tem 7h20 por dia passa a 8h, com linha no histórico vigente desde 01/12/2026.
//   Simular:  TZ=UTC npx tsx src/ajuste-turnos-5x2.ts
//   Gravar:   TZ=UTC npx tsx src/ajuste-turnos-5x2.ts --gravar
import "dotenv/config";
import { prisma } from "./config/database.js";
import { trocarTurnosPara8h } from "./modules/payroll/turnos-5x2-lote.js";

const gravar = process.argv.includes("--gravar");
const servidor = (() => { try { return new URL(process.env.DATABASE_URL ?? "").host || "(sem DATABASE_URL)"; } catch { return "(DATABASE_URL ilegível)"; } })();
console.log(`Banco: ${servidor}`);
trocarTurnosPara8h(prisma, { gravar })
  .then((lista) => {
    console.log(`${gravar ? "Trocados" : "Simulação — trocaria"}: ${lista.length} turno(s) de 7h20 para 8h.`);
    for (const t of lista) console.log(` - ${t.nome}: ${t.de} → ${t.para}`);
  })
  .catch((e) => { console.error("Erro:", e instanceof Error ? e.message : e); process.exitCode = 1; })
  .finally(() => prisma.$disconnect());
