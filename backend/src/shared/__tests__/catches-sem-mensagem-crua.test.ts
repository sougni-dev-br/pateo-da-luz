import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, test } from "vitest";

// Guarda: em src/modules, o texto de um erro capturado só sai por `safeErrorMessage` (shared/http-error.ts),
// que troca a mensagem do Prisma por uma segura. Os dois jeitos de repassar o texto cru são barrados aqui.

const modulos = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../modules");

const CRU = /instanceof Error\s*\?\s*\(?\s*(\w+)(?:\.stack \?\? \1)?\.message|\(\w+ as Error\)\.message/g;

// Usos que não chegam à tela: log, classificação do texto antes de responder ou erro que não vem do banco.
// Auditoria NÃO é exceção: a tela de Auditoria mostra o conteúdo gravado.
const PERMITIDOS: Array<[arquivo: string, trecho: string]> = [
  ["imports/import.routes.ts", 'const message = error instanceof Error ? error.message : "";'],
  ["imports/import.routes.ts", "error: error instanceof Error ? error.message : error"],
  ["security/auth.routes.ts", 'newValue: { message: error instanceof Error ? error.message : "jwt_config_error" }'],
  ["payroll/ficha-importacao.routes.ts", "const mensagem = conhecido ?"],
  // Classifica o erro do OpenSSL (senha errada x arquivo inválido); a tela recebe só uma das duas frases fixas.
  ["fiscal/certificado.ts", 'const mensagem = erro instanceof Error ? erro.message : "";'],
  // Erro do envio do resumo (WhatsApp/e-mail), não do banco; sai sem números de telefone (semNumeros).
  ["pdv/resumo.service.ts", 'return { status: "FALHOU", erro: semNumeros(erro instanceof Error ? erro.message : "Erro desconhecido no envio.") };'],
];

function arquivos(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((f) => {
    const p = path.join(dir, f.name);
    if (f.isDirectory()) return f.name === "__tests__" ? [] : arquivos(p);
    return p.endsWith(".ts") ? [p] : [];
  });
}

describe("catches em src/modules", () => {
  test("nenhum repassa a mensagem crua do erro", () => {
    const achados = arquivos(modulos).flatMap((arquivo) => {
      const relativo = path.relative(modulos, arquivo).replace(/\\/g, "/");
      const texto = readFileSync(arquivo, "utf8");
      const linhas = texto.split(/\r?\n/);
      return [...texto.matchAll(CRU)].flatMap((m) => {
        const numero = texto.slice(0, m.index).split("\n").length;
        const linha = linhas[numero - 1].trim();
        if (linha.includes("console.")) return [];
        if (PERMITIDOS.some(([a, trecho]) => a === relativo && linha.includes(trecho))) return [];
        return [`${relativo}:${numero}: ${linha.slice(0, 120)}`];
      });
    });
    expect(achados).toEqual([]);
  });
});
