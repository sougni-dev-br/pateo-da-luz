// PDV, fase A1 (docs/PDV_A1_SEPARACAO_PLANO.md §6.4): papéis e permissões do PDV a partir do que cada pessoa pode
// hoje no ERP. Por padrão só mostra o que faria; grava só com --aplicar. Depois confere: tem que dar zero diferenças.
// Só no banco local e com autorização; em produção, entra no checklist do dia (R-A1-7). Roda de novo sem duplicar.
//   npx tsx scripts/pdv-a1-papeis.ts            (só mostra)
//   npx tsx scripts/pdv-a1-papeis.ts --aplicar  (grava e confere)
// Imprime contagens e ids de pessoa; nunca senha ou hash.
import { prisma } from "../src/config/database.js";
import { aplicar, conferir, planejar } from "../src/modules/pdv/a1/papeis.js";
import { usarPonte } from "../src/modules/pdv/erp/ponte.js";
import { ponteErp } from "../src/modules/pdv/erp/ponte-erp.js";

// Os papéis saem dos perfis do ERP.
usarPonte(ponteErp);

async function main() {
  const gravar = process.argv.includes("--aplicar");
  const plano = await planejar();
  console.log(`Papéis: ${plano.papeis.map((p) => `${p.nome}${p.tudo ? " (tudo)" : ` (${Object.keys(p.permissoes).length} chaves)`}`).join(", ")}`);
  console.log(`Pessoas novas (usuário ativo com permissão do PDV que ainda não era pessoa): ${plano.pessoasNovas.length}`);
  for (const p of plano.pessoasNovas) console.log(`  + ${p.id}`);
  console.log(`Papel a dar ou trocar: ${plano.papelDaPessoa.length}`);
  for (const p of plano.papelDaPessoa) console.log(`  ${p.pessoaId} → ${p.papel}`);
  console.log(`Ajustes individuais a gravar: ${plano.ajustesGravar.length}; a tirar: ${plano.ajustesTirar.length}`);
  for (const a of plano.ajustesGravar) console.log(`  ${a.pessoaId} ${a.chave}: ${Object.entries(a.acoes).filter(([, v]) => v).map(([k]) => k).join(",") || "nada (bloqueio)"}`);
  for (const a of plano.ajustesTirar) console.log(`  - ${a.pessoaId} ${a.chave}`);

  if (!gravar) {
    console.log("\nNada foi gravado. Para gravar: --aplicar");
    return 0;
  }
  await aplicar(plano);
  const diferencas = await conferir();
  console.log(`\nGravado. Conferência ERP × PDV: ${diferencas.length} diferença(s).`);
  for (const d of diferencas) console.log(`  ${d.pessoaId} ${d.chave}: ERP ${JSON.stringify(d.erp)} | PDV ${JSON.stringify(d.pdv)}`);
  return diferencas.length === 0 ? 0 : 1;
}

main()
  .then((codigo) => { process.exitCode = codigo; })
  .catch((erro: unknown) => {
    console.error("Falhou:", erro instanceof Error ? erro.message : erro);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
