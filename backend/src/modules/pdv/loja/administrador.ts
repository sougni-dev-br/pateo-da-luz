// Quem está no terminal é administrador deste computador? No Windows, "fltmc" só responde a um terminal elevado.
// É um aviso de uso: quem barra de verdade é a permissão de leitura do arquivo com o acesso ao banco (instalador).
import { execFileSync } from "node:child_process";
import { join } from "node:path";

export function ehAdministradorDoComputador(): boolean {
  if (process.platform !== "win32") return process.getuid?.() === 0;
  try {
    // Caminho completo: um "fltmc.exe" plantado na pasta atual não pode responder por ele.
    execFileSync(join(process.env.SystemRoot ?? "C:/Windows", "System32", "fltmc.exe"), [], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
}
