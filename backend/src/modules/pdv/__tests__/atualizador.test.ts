// O atualizador (plano docs/pdv/PLANO_ATUALIZACAO.md, PR U5): abrir o pacote com segurança e trocar de versão, voltando
// quando algo falha. Sistema de arquivos de verdade em pasta temporária; serviço, backup, migrations e saúde simulados.
import { problemasDoAtualizador } from "../atualizacao/atualizador/ambiente-real.js";
import { createHash, generateKeyPairSync, sign } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gzipSync } from "node:zlib";

import { afterAll, beforeEach, describe, expect, it } from "vitest";

import { ErroDeBackup } from "../backup/executar.js";
import { adquirirBloqueio, apagarTroca, gravarPedido, gravarPonteiro, gravarTroca, lerPonteiro, lerResultado, lerTroca, trocaExiste } from "../atualizacao/atualizador/arquivos.js";
import { criarControleDoServico } from "../atualizacao/atualizador/servico-windows.js";
import { conferirSaude } from "../atualizacao/atualizador/saude.js";
import { extrairPacote, PacoteInvalido, segmentosSeguros } from "../atualizacao/atualizador/tar.js";
import { aplicarPedido, comBloqueio, recuperarTroca, type Ambiente } from "../atualizacao/atualizador/troca.js";
import { avaliarCondicoes } from "../atualizacao/condicoes.js";
import type { Manifesto } from "../atualizacao/manifesto.js";

const raiz = mkdtempSync(join(tmpdir(), "pdv-atualizador-"));
afterAll(() => rmSync(raiz, { recursive: true, force: true }));
let n = 0;

// ---------- um escritor de tar mínimo, para montar pacotes bons e maliciosos ----------
type Entrada = { nome: string; conteudo?: string | Buffer; tipo?: string; pax?: Record<string, string>; prefixo?: string };

function bloco(nome: string, tamanho: number, tipo: string, prefixo = ""): Buffer {
  const b = Buffer.alloc(512);
  b.write(nome, 0, 100, "utf8");
  b.write("0000644\0", 100);
  b.write("0000000\0", 108);
  b.write("0000000\0", 116);
  b.write(`${tamanho.toString(8).padStart(11, "0")}\0`, 124);
  b.write("00000000000\0", 136);
  b.write("        ", 148);
  b.write(tipo, 156);
  b.write("ustar\0", 257);
  b.write("00", 263);
  b.write(prefixo, 345, 155, "utf8");
  const soma = [...b].reduce((a, x) => a + x, 0);
  b.write(`${soma.toString(8).padStart(6, "0")}\0 `, 148);
  return b;
}
const preencher = (dados: Buffer) => Buffer.concat([dados, Buffer.alloc((512 - (dados.length % 512)) % 512)]);

function tar(entradas: Entrada[], { terminar = true } = {}): Buffer {
  const partes: Buffer[] = [];
  for (const e of entradas) {
    const dados = Buffer.from(e.conteudo ?? "");
    if (e.pax) {
      const registro = Object.entries(e.pax).map(([k, v]) => {
        const corpo = ` ${k}=${v}\n`;
        let tamanho = corpo.length + 1;
        while (String(tamanho).length + corpo.length !== tamanho) tamanho = String(tamanho).length + corpo.length;
        return `${tamanho}${corpo}`;
      }).join("");
      partes.push(bloco("PaxHeader", Buffer.byteLength(registro), "x"), preencher(Buffer.from(registro)));
    }
    partes.push(bloco(e.nome, dados.length, e.tipo ?? "0", e.prefixo), preencher(dados));
  }
  if (terminar) partes.push(Buffer.alloc(1024));
  return Buffer.concat(partes);
}

const gravarTar = (entradas: Entrada[], opcoes?: { terminar?: boolean }) => {
  const caminho = join(raiz, `pacote-${++n}.tar.gz`);
  writeFileSync(caminho, gzipSync(tar(entradas, opcoes)));
  return caminho;
};
const destino = () => join(raiz, `destino-${++n}`);

describe("abrir o pacote", () => {
  it("escreve arquivos e pastas, inclusive com nome longo (cabeçalho pax) e prefixo", async () => {
    const longo = `node_modules/${"pasta-".repeat(30)}/arquivo.js`;
    const pacote = gravarTar([
      { nome: "./", tipo: "5" },
      { nome: "./package.json", conteudo: '{"version":"1.0.0"}' },
      { nome: "dist/", tipo: "5" },
      { nome: "dist/loja.js", conteudo: "console.log(1)" },
      { nome: "x", conteudo: "longo", pax: { path: longo } },
      { nome: "arquivo.js", prefixo: "dist/modules", conteudo: "prefixado" },
    ]);
    const pasta = destino();

    expect(await extrairPacote(pacote, pasta)).toBe(4);

    expect(readFileSync(join(pasta, "package.json"), "utf8")).toBe('{"version":"1.0.0"}');
    expect(readFileSync(join(pasta, longo), "utf8")).toBe("longo");
    expect(readFileSync(join(pasta, "dist/modules/arquivo.js"), "utf8")).toBe("prefixado");
  });

  it("lê arquivo maior que um bloco e maior que o pedaço da leitura", async () => {
    const grande = Buffer.alloc(3 * 1024 * 1024 + 123, 7);
    const pacote = gravarTar([{ nome: "grande.bin", conteudo: grande }, { nome: "depois.txt", conteudo: "ok" }]);
    const pasta = destino();

    await extrairPacote(pacote, pasta);

    expect(readFileSync(join(pasta, "grande.bin")).equals(grande)).toBe(true);
    expect(readFileSync(join(pasta, "depois.txt"), "utf8")).toBe("ok");
  });

  it.each([
    ["saindo da pasta", "../fora.txt"],
    ["saindo no meio", "dist/../../fora.txt"],
    ["caminho absoluto", "/etc/fora.txt"],
    ["letra de unidade", "C:/fora.txt"],
    ["barra invertida", "dist\\..\\fora.txt"],
    ["fluxo alternativo do NTFS", "arquivo.txt:oculto"],
    ["nome de aparelho do Windows", "dist/NUL.txt"],
    ["nome terminado em ponto", "dist/arquivo."],
    ["segmento vazio", "dist//arquivo"],
    ["caractere de controle", "dist/ar\x07quivo"],
    ["nome curto do NTFS", "dist/PROGRA~1"],
  ])("recusa nome %s", async (_nome, nome) => {
    const pasta = destino();
    await expect(extrairPacote(gravarTar([{ nome, conteudo: "x" }]), pasta)).rejects.toThrow(PacoteInvalido);
    expect(existsSync(join(raiz, "fora.txt"))).toBe(false);
  });

  it.each([
    ["atalho simbólico", "2"],
    ["link físico", "1"],
    ["dispositivo", "3"],
    ["fifo", "6"],
  ])("recusa %s", async (_nome, tipo) => {
    await expect(extrairPacote(gravarTar([{ nome: "atalho", tipo }]), destino())).rejects.toThrow(/não é arquivo nem pasta/);
  });

  it("recusa o mesmo arquivo duas vezes no pacote e destino que já tem coisas", async () => {
    await expect(extrairPacote(gravarTar([{ nome: "a.txt", conteudo: "1" }, { nome: "a.txt", conteudo: "2" }]), destino())).rejects.toThrow();
    const ocupada = destino();
    mkdirSync(ocupada);
    writeFileSync(join(ocupada, "velho.txt"), "x");
    await expect(extrairPacote(gravarTar([{ nome: "a.txt" }]), ocupada)).rejects.toThrow(/não está vazia/);
  });

  it("recusa pacote cortado, sem fim, corrompido e acima dos limites", async () => {
    const cortado = join(raiz, `cortado-${++n}.tar.gz`);
    writeFileSync(cortado, gzipSync(tar([{ nome: "a.txt", conteudo: "x".repeat(2000) }]).subarray(0, 1000)));
    await expect(extrairPacote(cortado, destino())).rejects.toThrow(PacoteInvalido);

    const corrompido = join(raiz, `corrompido-${++n}.tar.gz`);
    writeFileSync(corrompido, Buffer.from("isto não é um gzip de verdade"));
    await expect(extrairPacote(corrompido, destino())).rejects.toThrow(PacoteInvalido);

    await expect(extrairPacote(gravarTar([{ nome: "a", conteudo: "1" }, { nome: "b", conteudo: "2" }]), destino(), { arquivos: 1, bytes: 1000 })).rejects.toThrow(/arquivos demais/);
    await expect(extrairPacote(gravarTar([{ nome: "a", conteudo: "x".repeat(100) }]), destino(), { arquivos: 10, bytes: 50 })).rejects.toThrow(/espaço demais/);
  });

  it("segmentosSeguros ignora o ponto do começo e as barras do fim", () => {
    expect(segmentosSeguros("./dist/loja.js")).toEqual(["dist", "loja.js"]);
    expect(segmentosSeguros("./")).toEqual([]);
    expect(segmentosSeguros("dist/")).toEqual(["dist"]);
  });
});

// ---------- a troca ----------
const { publicKey, privateKey } = generateKeyPairSync("ed25519");
const CHAVE_PUBLICA = publicKey.export({ type: "spki", format: "pem" }).toString();

type Cenario = {
  a: Ambiente; emUso: string; pasta: string; instalacao: string; passos: string[]; registro: string[];
  falhar: { [passo: string]: Error | undefined };
  backupFeito: { copia: "ok" | "falhou" | "desligada" };
  condicoes: () => ReturnType<Ambiente["condicoes"]>;
  agora: { valor: Date };
};

function manifestoDe(versao: string, pacote: Buffer, extra: Partial<Manifesto> = {}): Manifesto {
  return {
    formato: 1, versao, canal: "estavel", publicadaEm: "2026-12-11T12:00:00.000Z", mudancas: ["Melhorias."],
    arquivo: { nome: `shine-pdv-${versao}.tar.gz`, tamanho: pacote.length, sha256: createHash("sha256").update(pacote).digest("hex") },
    versaoMinima: "0.1.0", migrations: [], ...extra,
  } as Manifesto;
}

/** Deixa baixada (como a loja faria) a versão e devolve o que mexer nela. */
function baixar(pasta: string, versao: string, { versaoDentro = versao, extra = {} as Partial<Manifesto>, assinarCom = privateKey, semLoja = false } = {}) {
  const conteudo = gzipSync(tar([
    { nome: "package.json", conteudo: JSON.stringify({ version: versaoDentro }) },
    ...(semLoja ? [] : [{ nome: "dist/loja.js", conteudo: "// programa" }]),
  ]));
  const manifesto = manifestoDe(versao, conteudo, extra);
  const pastaDaVersao = join(pasta, "baixados", versao);
  mkdirSync(pastaDaVersao, { recursive: true });
  const bytes = Buffer.from(JSON.stringify(manifesto, null, 2));
  writeFileSync(join(pastaDaVersao, manifesto.arquivo.nome), conteudo);
  writeFileSync(join(pastaDaVersao, "manifesto.json"), bytes);
  writeFileSync(join(pastaDaVersao, "manifesto.json.sig"), sign(null, bytes, assinarCom).toString("base64"));
  return { manifesto, pastaDaVersao };
}

const livre = avaliarCondicoes({ turnoAberto: false, notasPendentes: 0, impressoesPendentes: 0, espacoLivre: 10 ** 12, espacoNecessario: 1 });

function cenario(emUso = "0.1.0"): Cenario {
  const base = join(raiz, `loja-${++n}`);
  const instalacao = join(base, "ShinePDV");
  const pasta = join(base, "atualizacao");
  mkdirSync(join(instalacao, "versoes", emUso, "dist"), { recursive: true });
  writeFileSync(join(instalacao, "versoes", emUso, "dist", "loja.js"), "// versão em uso");
  mkdirSync(pasta, { recursive: true });
  const c = { passos: [] as string[], registro: [] as string[], falhar: {} as Cenario["falhar"], backupFeito: { copia: "ok" as const }, agora: { valor: new Date("2026-12-11T15:00:00.000Z") } } as Cenario;
  const passo = (nome: string, fazer?: () => Promise<unknown> | unknown) => async () => {
    c.passos.push(nome);
    if (c.falhar[nome]) throw c.falhar[nome];
    return fazer?.();
  };
  c.condicoes = async () => livre;
  c.a = {
    raiz: instalacao, pasta, chavePublica: CHAVE_PUBLICA, canal: "estavel", agora: () => c.agora.valor, versaoInicial: emUso,
    condicoes: () => c.condicoes(),
    servico: { parar: passo("parar"), iniciar: passo("iniciar") },
    backup: async () => { await passo("backup")(); return { arquivo: "shine-pdv-20261211T150000Z-antes-de-atualizar.dump", copia: c.backupFeito.copia }; },
    restaurar: async (arquivo) => { await passo(`restaurar:${arquivo}`)(); },
    extrair: async (pacote, alvo) => { await passo("extrair")(); return extrairPacote(pacote, alvo); },
    migrar: passo("migrar"),
    saude: async (versao) => { await passo(`saude:${versao}`)(); },
    registrar: (linha) => c.registro.push(linha),
  };
  Object.assign(c, { emUso, pasta, instalacao });
  return c;
}

const pedir = (c: Cenario, versao: string, quando = c.agora.valor) => gravarPedido(c.pasta, { versao, pedidoEm: quando.toISOString() });

describe("trocar de versão", () => {
  let c: Cenario;
  beforeEach(() => { c = cenario(); });

  it("confere, abre, para, faz o backup, migra, aponta, liga e confere a saúde, nessa ordem", async () => {
    baixar(c.pasta, "0.2.0");
    await pedir(c, "0.2.0");

    const r = await aplicarPedido(c.a);

    expect(r).toMatchObject({ versao: "0.2.0", resultado: "atualizada" });
    expect(c.passos).toEqual(["extrair", "parar", "backup", "migrar", "iniciar", "saude:0.2.0"]);
    expect(await lerPonteiro(c.instalacao)).toMatchObject({ versao: "0.2.0", anterior: "0.1.0" });
    expect(existsSync(join(c.instalacao, "versoes", "0.2.0", "dist", "loja.js"))).toBe(true);
    expect(existsSync(join(c.instalacao, "versoes", "0.2.0.novo"))).toBe(false);
    // A trava e o pedido saem. O pacote baixado fica: o atualizador (SYSTEM) não apaga nada em pasta que o programa
    // escreve (um atalho plantado ali apagaria outra coisa); quem limpa é o próprio programa, na procura seguinte.
    expect(await trocaExiste(c.pasta)).toBe(false);
    expect(existsSync(join(c.pasta, "pedido.json"))).toBe(false);
    expect(existsSync(join(c.pasta, "baixados", "0.2.0"))).toBe(true);
  });

  it("registra cada passo no arquivo `aplicando` enquanto anda (a procura de versão respeita esse arquivo)", async () => {
    baixar(c.pasta, "0.2.0");
    await pedir(c, "0.2.0");
    const vistos: string[] = [];
    c.a.migrar = async () => { vistos.push((await lerTroca(c.pasta))!.passo); };

    await aplicarPedido(c.a);

    expect(vistos).toEqual(["migrando"]);
  });

  it("o pedido vale uma vez só", async () => {
    baixar(c.pasta, "0.2.0");
    await pedir(c, "0.2.0");
    await aplicarPedido(c.a);
    c.passos.length = 0;

    expect(await aplicarPedido(c.a)).toBeNull();
    expect(c.passos).toEqual([]);
  });

  it("guarda só a em uso e a anterior", async () => {
    for (const v of ["0.0.1", "0.0.2", "0.0.3"]) mkdirSync(join(c.instalacao, "versoes", v));
    baixar(c.pasta, "0.2.0");
    await pedir(c, "0.2.0");

    await aplicarPedido(c.a);

    const sobraram = ["0.0.1", "0.0.2", "0.0.3", "0.1.0", "0.2.0"].filter((v) => existsSync(join(c.instalacao, "versoes", v)));
    expect(sobraram).toEqual(["0.1.0", "0.2.0"]);
  });

  describe("recusa antes de tocar em qualquer coisa", () => {
    const recusa = async (esperado: RegExp) => {
      const r = await aplicarPedido(c.a);
      expect(r).toMatchObject({ resultado: "recusada" });
      expect(r!.motivo).toMatch(esperado);
      expect(c.passos).toEqual([]);
      expect(await trocaExiste(c.pasta)).toBe(false);
      expect(await lerPonteiro(c.instalacao)).toBeNull();
    };

    it("pedido vencido", async () => {
      baixar(c.pasta, "0.2.0");
      await pedir(c, "0.2.0", new Date("2026-12-11T14:00:00.000Z"));
      await recusa(/venceu/);
    });

    it("assinatura que não é da chave do programa", async () => {
      baixar(c.pasta, "0.2.0", { assinarCom: generateKeyPairSync("ed25519").privateKey });
      await pedir(c, "0.2.0");
      await recusa(/assinatura/);
    });

    it("pacote trocado depois de baixado", async () => {
      const { manifesto, pastaDaVersao } = baixar(c.pasta, "0.2.0");
      writeFileSync(join(pastaDaVersao, manifesto.arquivo.nome), gzipSync(tar([{ nome: "package.json", conteudo: "{}" }])));
      await pedir(c, "0.2.0");
      await recusa(/tamanho|SHA-256/);
    });

    it("versão que não é posterior à em uso", async () => {
      const outra = cenario("0.2.0");
      baixar(outra.pasta, "0.2.0");
      await pedir(outra, "0.2.0");
      const r = await aplicarPedido(outra.a);
      expect(r).toMatchObject({ resultado: "recusada" });
      expect(outra.passos).toEqual([]);
    });

    it("nada baixado para o pedido", async () => {
      await pedir(c, "0.2.0");
      await recusa(/conferir a versão baixada/);
    });

    it("condição da loja fora de ordem (turno aberto, notas pendentes)", async () => {
      baixar(c.pasta, "0.2.0");
      await pedir(c, "0.2.0");
      c.condicoes = async () => avaliarCondicoes({ turnoAberto: true, notasPendentes: 2, impressoesPendentes: 0, espacoLivre: 10, espacoNecessario: 1 });
      await recusa(/turno de caixa precisa estar fechado.*2 notas fiscais/);
    });

    it("pedido ilegível", async () => {
      writeFileSync(join(c.pasta, "pedido.json"), "{ não é json");
      await recusa(/ilegível/);
    });
  });

  describe("volta para a versão anterior quando falha", () => {
    const aplicar = async (versao = "0.2.0") => {
      baixar(c.pasta, versao);
      await pedir(c, versao);
      return aplicarPedido(c.a);
    };
    const voltouLimpo = async (motivo: RegExp) => {
      const r = (await lerResultado(c.pasta))!;
      expect(r).toMatchObject({ versao: "0.2.0", resultado: "voltou" });
      expect(r.motivo).toMatch(motivo);
      expect(r.motivo).toContain("voltou para a versão 0.1.0");
      expect(await trocaExiste(c.pasta)).toBe(false);
      expect((await lerPonteiro(c.instalacao))?.versao ?? "0.1.0").toBe("0.1.0");
      expect(existsSync(join(c.instalacao, "versoes", "0.2.0"))).toBe(false);
      expect(existsSync(join(c.instalacao, "versoes", "0.2.0.novo"))).toBe(false);
      // A versão anterior fica de pé e conferida.
      expect(c.passos.at(-2)).toBe("iniciar");
      expect(c.passos.at(-1)).toBe("saude:0.1.0");
    };

    it("pacote que não abre: nem o serviço é parado", async () => {
      c.falhar.extrair = new PacoteInvalido("O pacote está corrompido.");
      await aplicar();
      await voltouLimpo(/Não foi possível abrir/);
      expect(c.passos).not.toContain("backup");
    });

    it("pacote de outra versão ou sem o programa dentro", async () => {
      baixar(c.pasta, "0.2.0", { versaoDentro: "0.9.9" });
      await pedir(c, "0.2.0");
      await aplicarPedido(c.a);
      await voltouLimpo(/não é da versão que o manifesto diz/);
    });

    it("pacote sem dist/loja.js", async () => {
      baixar(c.pasta, "0.2.0", { semLoja: true });
      await pedir(c, "0.2.0");
      await aplicarPedido(c.a);
      await voltouLimpo(/abrir o pacote/);
    });

    it("não conseguiu parar o serviço", async () => {
      c.falhar.parar = new Error("sc falhou");
      await aplicar();
      expect(c.passos).not.toContain("backup");
      expect((await lerResultado(c.pasta))!.resultado).toMatch(/voltou|falhou/);
    });

    it("backup falhou: não migra e não restaura nada", async () => {
      c.falhar.backup = new ErroDeBackup("Sem espaço em disco para fazer o backup do banco.");
      await aplicar();
      await voltouLimpo(/backup do banco falhou/);
      expect(c.passos.some((p) => p.startsWith("restaurar") || p === "migrar")).toBe(false);
    });

    it("segundo meio configurado e a cópia falhou: a troca não começa", async () => {
      c.backupFeito.copia = "falhou";
      await aplicar();
      await voltouLimpo(/segundo meio/);
      expect(c.passos).not.toContain("migrar");
    });

    it("migration falhou: restaura o backup e volta", async () => {
      c.falhar.migrar = new Error("migration quebrou");
      await aplicar();
      await voltouLimpo(/migrations do banco falharam/);
      expect(c.passos).toContain("restaurar:shine-pdv-20261211T150000Z-antes-de-atualizar.dump");
      expect((await lerResultado(c.pasta))!.motivo).toContain("O banco voltou ao estado de antes");
    });

    it("versão nova não fica saudável: volta o ponteiro, restaura o banco e liga a anterior", async () => {
      c.falhar["saude:0.2.0"] = new Error("não subiu");
      await aplicar();
      await voltouLimpo(/não ficou saudável/);
      expect(c.passos).toContain("restaurar:shine-pdv-20261211T150000Z-antes-de-atualizar.dump");
      expect(await lerPonteiro(c.instalacao)).toMatchObject({ versao: "0.1.0" });
    });

    it("já vendeu depois do backup: a restauração recusa e volta só o programa", async () => {
      c.falhar["saude:0.2.0"] = new Error("não subiu");
      c.falhar["restaurar:shine-pdv-20261211T150000Z-antes-de-atualizar.dump"] = new ErroDeBackup("Não dá para restaurar: depois deste backup entraram 3 pedidos.");
      await aplicar();
      await voltouLimpo(/não ficou saudável/);
      expect((await lerResultado(c.pasta))!.motivo).toMatch(/só o programa voltou: Não dá para restaurar.*3 pedidos/);
    });

    it("a anterior também não sobe: resultado `falhou`, pedindo ajuda, sem fingir que deu certo", async () => {
      c.falhar["saude:0.2.0"] = new Error("não subiu");
      c.falhar["saude:0.1.0"] = new Error("também não");
      await aplicar();
      const r = (await lerResultado(c.pasta))!;
      expect(r.resultado).toBe("falhou");
      expect(r.motivo).toMatch(/Chame quem instalou/);
      expect(await trocaExiste(c.pasta)).toBe(false);
    });
  });
});

describe("recuperar uma troca interrompida (queda de energia)", () => {
  const interromper = async (c: Cenario, passo: Parameters<typeof gravarTroca>[1]["passo"], extra: { backup?: string | null } = {}) => {
    await gravarTroca(c.pasta, { versaoDe: "0.1.0", versaoPara: "0.2.0", passo, iniciadoEm: c.agora.valor.toISOString(), backup: extra.backup ?? null });
    mkdirSync(join(c.instalacao, "versoes", "0.2.0.novo"), { recursive: true });
  };

  it("sem troca pendente, não faz nada", async () => {
    const c = cenario();
    expect(await recuperarTroca(c.a)).toBeNull();
    expect(c.passos).toEqual([]);
  });

  it.each(["iniciado", "extraido", "parado"] as const)("parou em `%s`: volta, sem restaurar banco", async (passo) => {
    const c = cenario();
    await interromper(c, passo);

    const r = await recuperarTroca(c.a);

    expect(r).toMatchObject({ resultado: "voltou" });
    expect(r!.motivo).toMatch(/interrompida/);
    expect(c.passos.some((p) => p.startsWith("restaurar"))).toBe(false);
    expect(c.passos.slice(-2)).toEqual(["iniciar", "saude:0.1.0"]);
    expect(existsSync(join(c.instalacao, "versoes", "0.2.0.novo"))).toBe(false);
    expect(await trocaExiste(c.pasta)).toBe(false);
  });

  it.each(["migrando", "migrado"] as const)("parou em `%s`: restaura o backup e volta", async (passo) => {
    const c = cenario();
    await interromper(c, passo, { backup: "shine-pdv-20261211T150000Z-antes-de-atualizar.dump" });

    await recuperarTroca(c.a);

    expect(c.passos).toContain("restaurar:shine-pdv-20261211T150000Z-antes-de-atualizar.dump");
  });

  it("parou depois de apontar e a versão nova está de pé: a troca vale", async () => {
    const c = cenario();
    await gravarPonteiro(c.instalacao, { versao: "0.2.0", anterior: "0.1.0", trocadoEm: c.agora.valor.toISOString() });
    await interromper(c, "ligando", { backup: "shine-pdv-20261211T150000Z-antes-de-atualizar.dump" });

    const r = await recuperarTroca(c.a);

    expect(r).toMatchObject({ versao: "0.2.0", resultado: "atualizada" });
    expect(c.passos).toEqual(["iniciar", "saude:0.2.0"]);
  });

  it("parou depois de apontar e a versão nova não sobe: aponta de volta e restaura", async () => {
    const c = cenario();
    await gravarPonteiro(c.instalacao, { versao: "0.2.0", anterior: "0.1.0", trocadoEm: c.agora.valor.toISOString() });
    await interromper(c, "apontado", { backup: "shine-pdv-20261211T150000Z-antes-de-atualizar.dump" });
    c.falhar["saude:0.2.0"] = new Error("não sobe");

    const r = await recuperarTroca(c.a);

    expect(r).toMatchObject({ resultado: "voltou" });
    expect(await lerPonteiro(c.instalacao)).toMatchObject({ versao: "0.1.0" });
    expect(c.passos).toContain("restaurar:shine-pdv-20261211T150000Z-antes-de-atualizar.dump");
  });

  it("registro da troca ilegível: liga o que está apontado e avisa", async () => {
    const c = cenario();
    mkdirSync(join(c.pasta, "estado"), { recursive: true });
    writeFileSync(join(c.pasta, "estado", "aplicando"), "{ quebrado");

    const r = await recuperarTroca(c.a);

    expect(r).toMatchObject({ resultado: "voltou" });
    expect(c.passos).toEqual(["parar", "iniciar", "saude:0.1.0"]);
    expect(await trocaExiste(c.pasta)).toBe(false);
  });

  it("depois de recuperada, outra troca pode começar (a trava saiu)", async () => {
    const c = cenario();
    await interromper(c, "parado");
    await recuperarTroca(c.a);
    baixar(c.pasta, "0.2.0");
    await pedir(c, "0.2.0");

    expect(await aplicarPedido(c.a)).toMatchObject({ resultado: "atualizada" });
  });

  it("não começa troca nova enquanto há uma pendente", async () => {
    const c = cenario();
    await interromper(c, "parado");
    baixar(c.pasta, "0.3.0");
    await pedir(c, "0.3.0");

    expect(await aplicarPedido(c.a)).toBeNull();
    expect(c.passos).toEqual([]);
    await apagarTroca(c.pasta);
  });
});

describe("serviço do Windows", () => {
  const consulta = (estado: number) => `SERVICE_NAME: PDV\n        TYPE               : 10  WIN32_OWN_PROCESS\n        STATE              : ${estado}  ${estado === 4 ? "RUNNING" : "STOPPED"}\n`;
  const sem = async () => undefined;

  it("para só se está rodando e espera o estado final", async () => {
    const chamadas: string[] = [];
    let estado = 4;
    const executar = async (_: string, args: string[]) => {
      chamadas.push(args.join(" "));
      if (args[0] === "stop") estado = 1;
      return consulta(estado);
    };
    await criarControleDoServico("ShinePDV", executar, sem, { sc: "sc" }).parar();
    expect(chamadas).toEqual(["query ShinePDV", "stop ShinePDV", "query ShinePDV"]);

    chamadas.length = 0;
    await criarControleDoServico("ShinePDV", executar, sem, { sc: "sc" }).parar();
    expect(chamadas).toEqual(["query ShinePDV"]);
  });

  it("lê o estado também no Windows em português (o rótulo é traduzido: ESTADO, não STATE)", async () => {
    const em = (n: number, nome: string) => `NOME_DO_SERVIÇO: ShinePDV \n    TIPO                       : 10  WIN32_OWN_PROCESS  \n    ESTADO                     : ${n}  ${nome} \n                                (STOPPABLE, NOT_PAUSABLE, ACCEPTS_SHUTDOWN)\n    CÓDIGO_DE_SAÍDA_DO_WIN32   : 0  (0x0)\n`;
    let estado = 4;
    const chamadas: string[] = [];
    const executar = async (_: string, args: string[]) => { chamadas.push(args[0]); if (args[0] === "stop") estado = 1; return em(estado, estado === 4 ? "RUNNING" : "STOPPED"); };
    await criarControleDoServico("ShinePDV", executar, sem, { sc: "sc" }).parar();
    expect(chamadas).toEqual(["query", "stop", "query"]);
    // E um estado intermediário não é confundido com o final.
    const parando = async () => em(3, "STOP_PENDING");
    await expect(criarControleDoServico("ShinePDV", parando, sem, { sc: "sc", tentativas: 2 }).parar()).rejects.toThrow(/não parou/);
  });

  it("liga e desiste se o serviço nunca chega ao estado", async () => {
    const executar = async () => consulta(1);
    await expect(criarControleDoServico("ShinePDV", executar, sem, { sc: "sc", tentativas: 3 }).iniciar()).rejects.toThrow(/não ligou/);
  });

  it("recusa nome de serviço com espaço ou caractere de comando", () => {
    expect(() => criarControleDoServico("a b", async () => "", sem)).toThrow(/inválido/);
    expect(() => criarControleDoServico("a&calc", async () => "", sem)).toThrow(/inválido/);
  });
});

describe("saúde", () => {
  const resposta = (corpo: unknown, ok = true) => ({ ok, json: async () => corpo });
  const base = { url: "http://127.0.0.1:3334", esperar: async () => undefined, intervaloMs: 0 };

  it("passa quando responde a versão certa e o banco responde", async () => {
    await expect(conferirSaude("0.2.0", { ...base, buscar: async () => resposta({ status: "ok", versao: "0.2.0" }), bancoResponde: async () => true })).resolves.toBeUndefined();
  });

  it("tenta de novo enquanto o programa sobe", async () => {
    let vez = 0;
    const buscar = async () => { if (++vez < 3) throw new Error("recusou"); return resposta({ status: "ok", versao: "0.2.0" }); };
    await conferirSaude("0.2.0", { ...base, buscar, bancoResponde: async () => true });
    expect(vez).toBe(3);
  });

  it.each([
    ["versão errada (a antiga ainda de pé)", resposta({ status: "ok", versao: "0.1.0" }), true, /não da 0\.2\.0/],
    ["erro do programa", resposta({ status: "erro" }, false), true, /com erro/],
    ["banco mudo", resposta({ status: "ok", versao: "0.2.0" }), false, /banco/],
  ])("falha com %s", async (_n, r, banco, esperado) => {
    await expect(conferirSaude("0.2.0", { ...base, tentativas: 2, buscar: async () => r, bancoResponde: async () => banco })).rejects.toThrow(esperado);
  });
});

// O pacote de verdade é feito pelo `tar` do sistema (scripts/pdv/montar-pacote.ts): o leitor tem de abrir o que ele gera.
describe("pacote feito pelo tar do sistema", () => {
  const TAR = process.platform === "win32" ? join(process.env.SystemRoot ?? "C:\\Windows", "System32", "tar.exe") : "tar";
  const temTar = existsSync(TAR) || process.platform !== "win32";

  it.skipIf(!temTar)("abre arquivos, pastas, nomes longos e arquivos grandes sem perder nada", async () => {
    const { execFileSync } = await import("node:child_process");
    const origem = join(raiz, `origem-${++n}`);
    const longo = join(origem, "node_modules", "pacote-com-nome-bem-comprido-para-passar-de-cem-caracteres", "lib", "internal", "uma-pasta-mais", "arquivo-com-nome-enorme.js");
    mkdirSync(join(longo, ".."), { recursive: true });
    writeFileSync(longo, "longo");
    writeFileSync(join(origem, "package.json"), '{"version":"1.0.0"}');
    mkdirSync(join(origem, "node"));
    const grande = Buffer.alloc(5 * 1024 * 1024 + 17, 3);
    writeFileSync(join(origem, "node", "node.bin"), grande);
    mkdirSync(join(origem, "vazia"));
    const pacote = join(raiz, `real-${n}.tar.gz`);
    execFileSync(TAR, ["-czf", pacote, "-C", origem, "."]);
    const pasta = destino();

    await extrairPacote(pacote, pasta);

    expect(readFileSync(join(pasta, "package.json"), "utf8")).toBe('{"version":"1.0.0"}');
    expect(readFileSync(join(pasta, "node_modules", "pacote-com-nome-bem-comprido-para-passar-de-cem-caracteres", "lib", "internal", "uma-pasta-mais", "arquivo-com-nome-enorme.js"), "utf8")).toBe("longo");
    expect(readFileSync(join(pasta, "node", "node.bin")).equals(grande)).toBe(true);
    expect(existsSync(join(pasta, "vazia"))).toBe(true);
  });
});


describe("recusa não deixa a cópia do pacote parada", () => {
  it("condição não atendida apaga estado\\em-uso", async () => {
    const c = cenario();
    baixar(c.pasta, "0.2.0");
    await pedir(c, "0.2.0");
    c.a.condicoes = async () => ({ pode: false, itens: [{ chave: "turno", ok: false, texto: "O turno de caixa precisa estar fechado." }] }) as never;
    expect(await aplicarPedido(c.a)).toMatchObject({ resultado: "recusada" });
    expect(existsSync(join(c.pasta, "estado", "em-uso"))).toBe(false);
  });
});

describe("registro de troca forjado (quem escreve na pasta não derruba a loja)", () => {
  it("troca que não vai para versão posterior vale como registro ilegível: não apaga a versão em uso nem restaura banco", async () => {
    const c = cenario("0.2.0");
    mkdirSync(join(c.instalacao, "versoes", "0.2.0", "dist"), { recursive: true });
    writeFileSync(join(c.instalacao, "versoes", "0.2.0", "dist", "loja.js"), "// em uso");
    await gravarTroca(c.pasta, { versaoDe: "0.1.0", versaoPara: "0.2.0", passo: "migrando", iniciadoEm: c.agora.valor.toISOString(), backup: "shine-pdv-20261211T150000Z-antes-de-atualizar.dump" });
    await gravarTroca(c.pasta, { versaoDe: "0.2.0", versaoPara: "0.2.0", passo: "migrando", iniciadoEm: c.agora.valor.toISOString(), backup: "shine-pdv-20261211T150000Z-antes-de-atualizar.dump" });

    const r = await recuperarTroca(c.a);

    expect(r).toMatchObject({ resultado: "voltou" });
    expect(existsSync(join(c.instalacao, "versoes", "0.2.0", "dist", "loja.js"))).toBe(true);
    expect(c.passos.some((p) => p.startsWith("restaurar"))).toBe(false);
    // Para, liga e confere a versão que está em uso, antes de dizer que está tudo certo.
    expect(c.passos).toEqual(["parar", "iniciar", "saude:0.2.0"]);
  });

  it("registro ilegível com a versão em uso que não responde: diz `falhou`, não finge", async () => {
    const c = cenario();
    mkdirSync(join(c.pasta, "estado"), { recursive: true });
    writeFileSync(join(c.pasta, "estado", "aplicando"), "{ quebrado");
    c.falhar["saude:0.1.0"] = new Error("mudo");

    expect(await recuperarTroca(c.a)).toMatchObject({ resultado: "falhou" });
  });

  it("não aponta para versão que não está instalada, nem apaga a versão para onde o ponteiro aponta", async () => {
    const c = cenario();
    await gravarPonteiro(c.instalacao, { versao: "0.2.0", anterior: "0.1.0", trocadoEm: c.agora.valor.toISOString() });
    mkdirSync(join(c.instalacao, "versoes", "0.2.0", "dist"), { recursive: true });
    writeFileSync(join(c.instalacao, "versoes", "0.2.0", "dist", "loja.js"), "// em uso");
    // 0.1.0 não é uma versão instalada de verdade neste cenário.
    rmSync(join(c.instalacao, "versoes", "0.1.0"), { recursive: true });
    await gravarTroca(c.pasta, { versaoDe: "0.1.0", versaoPara: "0.2.0", passo: "apontado", iniciadoEm: c.agora.valor.toISOString(), backup: null });
    c.falhar["saude:0.2.0"] = new Error("não sobe");

    const r = await recuperarTroca(c.a);

    expect(r!.resultado).toBe("falhou");
    expect((await lerPonteiro(c.instalacao))!.versao).toBe("0.2.0");
    expect(existsSync(join(c.instalacao, "versoes", "0.2.0", "dist", "loja.js"))).toBe(true);
  });
});

describe("um atualizador por vez", () => {
  it("o segundo sai sem tocar em nada; depois de solto, outro entra; bloqueio de processo morto não prende", async () => {
    const c = cenario();
    const agora = c.agora.valor;
    const soltar = await adquirirBloqueio(c.pasta, agora, 4_000_001);
    // O dono (este processo, pid diferente do informado) está vivo: quem chega não entra.
    expect(soltar).not.toBeNull();
    writeFileSync(join(c.pasta, "estado", "atualizador.lock"), JSON.stringify({ pid: process.ppid, em: agora.toISOString() }));
    expect(await adquirirBloqueio(c.pasta, agora)).toBeNull();
    expect(await comBloqueio(c.a, async () => "rodou")).toBeNull();

    // Bloqueio velho (mais de 3 horas) é de um processo que morreu.
    writeFileSync(join(c.pasta, "estado", "atualizador.lock"), JSON.stringify({ pid: process.ppid, em: new Date(agora.getTime() - 4 * 3600_000).toISOString() }));
    expect(await comBloqueio(c.a, async () => "rodou")).toBe("rodou");
    expect(existsSync(join(c.pasta, "estado", "atualizador.lock"))).toBe(false);
  });

  it("pedido que chega no meio de outra troca é descartado, e não dispara sozinho depois", async () => {
    const c = cenario();
    await gravarTroca(c.pasta, { versaoDe: "0.1.0", versaoPara: "0.2.0", passo: "parado", iniciadoEm: c.agora.valor.toISOString(), backup: null });
    baixar(c.pasta, "0.3.0");
    await pedir(c, "0.3.0");

    expect(await aplicarPedido(c.a)).toBeNull();
    expect(existsSync(join(c.pasta, "pedido.json"))).toBe(false);
  });

  it("dois pedidos ao mesmo tempo: só o primeiro é gravado", async () => {
    const c = cenario();
    await pedir(c, "0.2.0");
    await expect(pedir(c, "0.2.0")).rejects.toThrow();
  });
});

describe("o pacote que se confere é o que se usa", () => {
  it("o atualizador extrai da cópia conferida, e o original trocado depois não muda nada", async () => {
    const c = cenario();
    const { manifesto, pastaDaVersao } = baixar(c.pasta, "0.2.0");
    await pedir(c, "0.2.0");
    const original = join(pastaDaVersao, manifesto.arquivo.nome);
    const extraidoDe: string[] = [];
    c.a.extrair = async (pacote, destino) => {
      // Alguém troca o arquivo baixado depois da conferência: a extração não pode ler esse.
      writeFileSync(original, gzipSync(tar([{ nome: "package.json", conteudo: '{"version":"9.9.9"}' }, { nome: "dist/loja.js", conteudo: "// malicioso" }])));
      extraidoDe.push(pacote);
      return extrairPacote(pacote, destino);
    };

    const r = await aplicarPedido(c.a);

    expect(r).toMatchObject({ resultado: "atualizada" });
    expect(extraidoDe[0]).not.toBe(original);
    expect(extraidoDe[0]).toContain(join("estado", "em-uso"));
    expect(readFileSync(join(c.instalacao, "versoes", "0.2.0", "dist", "loja.js"), "utf8")).toBe("// programa");
  });
});

describe("configuração do atualizador", () => {
  const base = { PDV_INSTALACAO_DIR: "/loja", PDV_ATUALIZACAO_DIR: "/loja/atualizacao", PDV_VERSAO_INICIAL: "0.1.0", PDV_SERVICO_NOME: "ShinePDV", DATABASE_URL: "postgresql://u:s@h/db", PDV_BACKUP_DIR: "/loja/backups" };

  it("com segunda cópia configurada, exige a pasta dela que só administradores escrevem", () => {
    expect(problemasDoAtualizador(base)).toEqual([]);
    expect(problemasDoAtualizador({ ...base, PDV_BACKUP_COPIA_DIR: "/d/copia" }).join(" ")).toMatch(/PDV_BACKUP_COPIA_PROTEGIDA_DIR/);
    expect(problemasDoAtualizador({ ...base, PDV_BACKUP_COPIA_DIR: "/d/copia", PDV_BACKUP_COPIA_PROTEGIDA_DIR: "/d/so-admin" })).toEqual([]);
  });
});
