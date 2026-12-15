// Liga a troca de versão ao computador de verdade: serviço do Windows, backup, migrations, saúde. O que muda de
// loja para loja vem do ambiente (variáveis), no mesmo estilo do programa da loja.
import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { appendFile, mkdir, readFile } from "node:fs/promises";
import { join, posix, win32 } from "node:path";

import { prisma } from "../../../../config/database.js";
import { fazerBackup, listarBackups } from "../../backup/backup.js";
import { aplicarRetencao } from "../../backup/retencao.js";
import { localDoMotivo } from "../../backup/tipos.js";
import { conexaoDe } from "../../backup/conexao.js";
import { ErroDeBackup, executarProgramaDoPg, limpar } from "../../backup/executar.js";
import { restaurarBackup } from "../../backup/restaurar.js";
import { contarMovimentoDaLoja, dependenciasDoBackup } from "../../backup/servico.js";
import { CHAVE_PUBLICA_DO_PDV } from "../chave-publica.js";
import { lerCondicoesDaLoja } from "../condicoes-da-loja.js";
import type { Manifesto } from "../manifesto.js";
import { descrever } from "./descrever.js";
import { liberarMigrationsFalhas, tabelaDeMigrationsAusente } from "./migrations-falhas.js";
import { conferirSaude } from "./saude.js";
import { criarControleDoServico } from "./servico-windows.js";
import { extrairPacote } from "./tar.js";
import type { Ambiente } from "./troca.js";

type Variaveis = Record<string, string | undefined>;

const completo = (c: string) => win32.isAbsolute(c) || posix.isAbsolute(c);
const esperar = (ms: number) => new Promise<void>((resolver) => setTimeout(resolver, ms));

export function problemasDoAtualizador(env: Variaveis): string[] {
  const problemas: string[] = [];
  for (const nome of ["PDV_INSTALACAO_DIR", "PDV_ATUALIZACAO_DIR"]) {
    if (!env[nome] || !completo(env[nome]!)) problemas.push(`${nome} precisa ser um caminho completo.`);
  }
  // Sem ponteiro (primeira troca), a versão em uso tem de ser dita: adivinhar poderia aceitar uma versão mais antiga.
  if (!/^\d+\.\d+\.\d+$/.test(env.PDV_VERSAO_INICIAL ?? "") && !(env.PDV_INSTALACAO_DIR && existsSync(join(env.PDV_INSTALACAO_DIR, "atual.json")))) {
    problemas.push("Defina PDV_VERSAO_INICIAL com a versão instalada (ex.: 0.1.0): ainda não existe atual.json.");
  }
  if (!env.PDV_SERVICO_NOME) problemas.push("Defina PDV_SERVICO_NOME com o nome do serviço do PDV.");
  if (!env.DATABASE_URL) problemas.push("Defina DATABASE_URL com o banco da loja.");
  if (!dependenciasDoBackup(env as NodeJS.ProcessEnv).dependencias) problemas.push("O backup precisa estar ligado (PDV_BACKUP_DIR): sem backup a troca não começa.");
  if (env.PDV_BACKUP_COPIA_DIR?.trim() && !env.PDV_BACKUP_COPIA_PROTEGIDA_DIR?.trim()) {
    problemas.push("Defina PDV_BACKUP_COPIA_PROTEGIDA_DIR, numa pasta que só administradores escrevem, para a segunda cópia do backup da atualização.");
  }
  return problemas;
}

const executarSemSaida = (programa: string, args: string[]) => new Promise<string>((resolver, rejeitar) => {
  execFile(programa, args, { windowsHide: true, timeout: 120_000 }, (erro, saida) => (erro && !saida ? rejeitar(erro) : resolver(saida)));
});

export function criarAmbienteReal(env: Variaveis = process.env): Ambiente {
  const raiz = env.PDV_INSTALACAO_DIR!;
  const pasta = env.PDV_ATUALIZACAO_DIR!;
  const canal = (env.PDV_ATUALIZACAO_CANAL?.trim() || "estavel") as Manifesto["canal"];
  const backup = dependenciasDoBackup(env as NodeJS.ProcessEnv).dependencias!;
  const senhaDoBanco = conexaoDe(env.DATABASE_URL!).senha;
  const porta = Number(env.PORT ?? 3334);
  const registrar = (linha: string) => {
    const texto = `${new Date().toISOString()} ${linha}`;
    console.log(texto);
    // Fora das pastas do programa: o SYSTEM não escreve onde a conta do serviço pode plantar um atalho.
    const logs = join(raiz, "protegido", "logs");
    mkdir(logs, { recursive: true }).then(() => appendFile(join(logs, "atualizador.log"), `${texto}\n`)).catch(() => undefined);
  };

  return {
    raiz,
    pasta,
    chavePublica: CHAVE_PUBLICA_DO_PDV,
    canal,
    agora: () => new Date(),
    versaoInicial: env.PDV_VERSAO_INICIAL ?? "",
    condicoes: (tamanhoDoPacote) => lerCondicoesDaLoja(pasta, tamanhoDoPacote),
    servico: criarControleDoServico(env.PDV_SERVICO_NOME!, executarSemSaida, esperar),
    backup: async () => {
      const { info, copia } = await fazerBackup("antes-de-atualizar", backup);
      // O programa não escreve na pasta protegida, então a limpeza dela é do atualizador.
      const { pasta: guardadoEm } = localDoMotivo(backup.config, "antes-de-atualizar");
      if (backup.config.protegida) await aplicarRetencao(guardadoEm, await listarBackups(guardadoEm)).catch((erro) => console.warn("Limpeza dos backups antigos:", descrever(erro)));
      return { arquivo: info.arquivo, copia };
    },
    restaurar: async (arquivo) => { await restaurarBackup(arquivo, { ...backup, contarMovimento: contarMovimentoDaLoja }); },
    extrair: (pacote, destino) => extrairPacote(pacote, destino),
    migrar: async (pastaDaVersao) => {
      // O Node e o Prisma são os do pacote novo: é a versão nova que sabe aplicar as migrations dela.
      const node = join(pastaDaVersao, "node", process.platform === "win32" ? "node.exe" : "node");
      const prismaDaVersao = (args: string[]) => executarProgramaDoPg(
        existsSync(node) ? node : process.execPath,
        [join("node_modules", "prisma", "build", "index.js"), ...args, "--schema", join("prisma", "schema.prisma")],
        // PGPASSWORD só serve para a mensagem de erro sair sem a senha.
        // O programa do pacote recebe só o que precisa, não tudo o que a tarefa tem no ambiente.
        { DATABASE_URL: env.DATABASE_URL, SystemRoot: env.SystemRoot, PATH: env.PATH, TEMP: env.TEMP, TZ: "UTC", PGPASSWORD: senhaDoBanco },
        pastaDaVersao,
      );
      // Uma falha de uma atualização anterior, sem restauração do banco, travaria esta: o Prisma recusa (P3009).
      await liberarMigrationsFalhas({
        listarFalhas: async () => {
          try {
            return (await prisma.$queryRaw<{ migration_name: string }[]>`select migration_name from _prisma_migrations where finished_at is null and rolled_back_at is null order by started_at`).map((linha) => linha.migration_name);
          } catch (erro) {
            if (tabelaDeMigrationsAusente(erro)) return []; // banco virgem: nada a liberar
            throw erro;
          }
        },
        lerSql: (nome) => readFile(join(pastaDaVersao, "prisma", "migrations", nome, "migration.sql"), "utf8").catch((erro: NodeJS.ErrnoException) => {
          if (erro.code === "ENOENT") return null;
          throw erro;
        }),
        marcarComoRevertida: async (nome) => { await prismaDaVersao(["migrate", "resolve", "--rolled-back", nome]); },
        registrar,
      });
      try {
        await prismaDaVersao(["migrate", "deploy"]);
      } catch (erro) {
        throw new ErroDeBackup(`As migrations do banco falharam: ${limpar(descrever(erro), senhaDoBanco)}`);
      }
    },
    saude: (versao) => conferirSaude(versao, {
      url: `http://127.0.0.1:${porta}`,
      esperar,
      bancoResponde: () => prisma.$queryRaw`select 1`.then(() => true, () => false),
    }),
    registrar,
  };
}
