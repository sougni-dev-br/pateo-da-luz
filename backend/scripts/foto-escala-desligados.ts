// Grava a fotografia da escala (EscalaDesligamentoDia) de quem JÁ foi desligado e ainda não tem foto.
//
//   npx tsx scripts/foto-escala-desligados.ts            → só mostra o que gravaria (nada é escrito)
//   npx tsx scripts/foto-escala-desligados.ts --apply    → grava (usa o banco do DATABASE_URL do .env)
//
// Só insere; dia que já tem foto fica como está. NUNCA rodar contra produção sem autorização do Eli.
import { prisma } from "../src/config/database.js";
import { gravarFotoDoDesligamento } from "../src/modules/payroll/escala-historica.service.js";

const aplicar = process.argv.includes("--apply");
const USUARIO_SCRIPT = "script-foto-escala-desligados";

async function main() {
  const desligados = await prisma.employee.findMany({
    where: { terminationDate: { not: null }, escalaDesligamento: { none: {} } },
    select: { id: true, firstName: true, lastName: true, admissionDate: true, terminationDate: true },
    orderBy: { terminationDate: "asc" },
  });
  console.log(`${desligados.length} desligado(s) sem fotografia da escala. Modo: ${aplicar ? "GRAVAR" : "simulação"}.`);
  for (const e of desligados) {
    const nome = `${e.firstName} ${e.lastName}`.trim();
    if (!aplicar) { console.log(`- ${nome}: gravaria a foto de ${e.admissionDate?.toISOString().slice(0, 10) ?? "(1º registro)"} a ${e.terminationDate?.toISOString().slice(0, 10)}`); continue; }
    const dias = await gravarFotoDoDesligamento(prisma, e, USUARIO_SCRIPT);
    console.log(`- ${nome}: ${dias} dia(s) gravado(s)`);
  }
}

main().catch((e) => { console.error(e); process.exitCode = 1; }).finally(() => prisma.$disconnect());
