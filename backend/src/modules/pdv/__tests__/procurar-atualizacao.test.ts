// Procurar, baixar e conferir a versão nova (plano docs/pdv/PLANO_ATUALIZACAO.md, PR U3). Sem banco e sem internet:
// a rede é trocada por uma de mentira e a pasta é temporária.
import { createHash } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterAll, beforeEach, describe, expect, it } from "vitest";

import { assinar, gerarChaves } from "../../../../scripts/pdv/chaves.js";
import { configDaAtualizacao } from "../atualizacao/config.js";
import { avaliarCondicoes } from "../atualizacao/condicoes.js";
import { nomeDoPacote, type Manifesto } from "../atualizacao/manifesto.js";
import { ARQUIVO_DE_TRAVA, criarProcurador, type Rede } from "../atualizacao/procurador.js";
import { destinoPublico, ErroDeRede } from "../atualizacao/rede.js";

const SENHA = "senha-de-teste-descartavel";
const chaves = gerarChaves(SENHA);
const outras = gerarChaves(SENHA);
const raiz = mkdtempSync(join(tmpdir(), "pdv-procurar-"));
afterAll(() => rmSync(raiz, { recursive: true, force: true }));

const BASE = "https://versoes.exemplo.test/shine-pdv";
const CONTEUDO = Buffer.from("pacote de mentira da versão 1.2.0");
const sha = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");

function manifestoDe(extra: Partial<Manifesto> = {}): Manifesto {
  const versao = extra.versao ?? "1.2.0";
  return {
    formato: 1, versao, canal: "estavel", publicadaEm: "2027-01-10T12:00:00.000Z", mudancas: ["Relatório novo"],
    arquivo: { nome: nomeDoPacote(versao), tamanho: CONTEUDO.length, sha256: sha(CONTEUDO) },
    versaoMinima: "1.0.0", migrations: [], ...extra,
  };
}

type Servidor = { manifesto: Manifesto; chave: string; conteudo: Buffer; fora: boolean };
function redeDeMentira(servidor: Servidor) {
  const pedidos: string[] = [];
  const rede: Rede = {
    async texto(url) {
      pedidos.push(url);
      if (servidor.fora) throw new ErroDeRede("ECONNREFUSED 10.0.0.1:443 (detalhe da rede que não deve ir à tela)");
      const bytes = Buffer.from(JSON.stringify(servidor.manifesto));
      if (url.endsWith(".sig")) return Buffer.from(assinar(bytes, servidor.chave, SENHA));
      return bytes;
    },
    async arquivo(url, destino, limite) {
      pedidos.push(url);
      if (servidor.fora) throw new ErroDeRede("ECONNREFUSED");
      if (servidor.conteudo.length > limite) throw new Error("passou do limite");
      writeFileSync(destino, servidor.conteudo);
    },
  };
  return { rede, pedidos };
}

let pasta: string;
let servidor: Servidor;
let n = 0;
beforeEach(() => {
  pasta = join(raiz, `loja-${++n}`);
  servidor = { manifesto: manifestoDe(), chave: chaves.privada, conteudo: CONTEUDO, fora: false };
});

const montar = (opcoes: { instalada?: string; canal?: "piloto" | "estavel"; livre?: number; chave?: string | null; agora?: string; necessario?: number } = {}) => {
  const { rede, pedidos } = redeDeMentira(servidor);
  const procurador = criarProcurador({
    config: { base: BASE, canal: opcoes.canal ?? "estavel", pasta },
    versaoInstalada: opcoes.instalada ?? "1.0.0",
    chavePublica: opcoes.chave === undefined ? chaves.publica : opcoes.chave,
    rede,
    agora: () => new Date(opcoes.agora ?? "2027-01-11T09:00:00.000Z"),
    espacoLivre: async () => opcoes.livre ?? 10 * 1024 ** 3,
    espacoNecessario: opcoes.necessario === undefined ? undefined : async () => opcoes.necessario!,
  });
  return { procurador, pedidos };
};

describe("procurar versão nova", () => {
  it("baixa, confere e deixa a versão disponível, com o que mudou", async () => {
    const { procurador, pedidos } = montar();

    const estado = await procurador.procurar();

    expect(estado.ultimoErro).toBeNull();
    expect(estado.disponivel).toMatchObject({ versao: "1.2.0", mudancas: ["Relatório novo"], publicadaEm: "2027-01-10T12:00:00.000Z" });
    expect(pedidos[0]).toBe(`${BASE}/manifesto-estavel.json`);
    expect(pedidos).toContain(`${BASE}/shine-pdv-1.2.0.tar.gz`);
    const guardado = join(pasta, "baixados", "1.2.0", "shine-pdv-1.2.0.tar.gz");
    expect(readFileSync(guardado)).toEqual(CONTEUDO);
    // Quem aplicar a atualização confere esta mesma cópia: o manifesto e a assinatura ficam ao lado dela.
    expect(existsSync(join(pasta, "baixados", "1.2.0", "manifesto.json"))).toBe(true);
    expect(existsSync(join(pasta, "baixados", "1.2.0", "manifesto.json.sig"))).toBe(true);
  });

  it("não baixa de novo o que já está conferido", async () => {
    const { procurador, pedidos } = montar();
    await procurador.procurar();
    pedidos.length = 0;

    await procurador.procurar();

    expect(pedidos.some((p) => p.endsWith(".tar.gz"))).toBe(false);
  });

  it("baixa de novo se a cópia guardada foi alterada", async () => {
    const { procurador, pedidos } = montar();
    await procurador.procurar();
    const guardado = join(pasta, "baixados", "1.2.0", "shine-pdv-1.2.0.tar.gz");
    chmodSync(guardado, 0o666);
    writeFileSync(guardado, "alterado");
    pedidos.length = 0;

    const estado = await procurador.procurar();

    expect(pedidos.some((p) => p.endsWith(".tar.gz"))).toBe(true);
    expect(estado.disponivel?.versao).toBe("1.2.0");
    expect(readFileSync(join(pasta, "baixados", "1.2.0", "shine-pdv-1.2.0.tar.gz"))).toEqual(CONTEUDO);
  });

  it("em dia: a versão oferecida é a instalada", async () => {
    const { procurador, pedidos } = montar({ instalada: "1.2.0" });

    const estado = await procurador.procurar();

    expect(estado.disponivel).toBeNull();
    expect(estado.ultimoErro).toBeNull();
    expect(estado.ultimaProcura).toBe("2027-01-11T09:00:00.000Z");
    expect(pedidos.some((p) => p.endsWith(".tar.gz"))).toBe(false);
  });

  it("depois de instalada, apaga o que tinha baixado", async () => {
    await montar().procurador.procurar();

    const estado = await montar({ instalada: "1.2.0" }).procurador.procurar();

    expect(estado.disponivel).toBeNull();
    expect(existsSync(join(pasta, "baixados", "1.2.0"))).toBe(false);
  });

  it("depois da troca, não oferece a versão que já está instalada, mesmo antes de procurar de novo", async () => {
    await montar({ instalada: "1.0.0" }).procurador.procurar();

    // O programa voltou já na versão nova; o pacote ainda está em `baixados` (o atualizador não apaga mais).
    const estado = await montar({ instalada: "1.2.0" }).procurador.estado();

    expect(estado.disponivel).toBeNull();
  });

  it("recusa assinatura de outra chave, sem baixar nada", async () => {
    servidor.chave = outras.privada;
    const { procurador, pedidos } = montar();

    const estado = await procurador.procurar();

    expect(estado.disponivel).toBeNull();
    expect(estado.ultimoErro).toMatch(/assinatura/i);
    expect(pedidos.some((p) => p.endsWith(".tar.gz"))).toBe(false);
  });

  it("sem chave pública no programa, não aceita nada", async () => {
    const estado = await montar({ chave: null }).procurador.procurar();

    expect(estado.disponivel).toBeNull();
    expect(estado.ultimoErro).toMatch(/chave pública/i);
  });

  it("recusa e apaga o pacote cujo SHA-256 não confere", async () => {
    servidor.conteudo = Buffer.from("pacote de mentira da versão 9.9.9");
    const { procurador } = montar();

    const estado = await procurador.procurar();

    expect(estado.disponivel).toBeNull();
    expect(estado.ultimoErro).toMatch(/SHA-256|tamanho/i);
    const sobras = existsSync(join(pasta, "baixados")) ? readdirSync(join(pasta, "baixados"), { recursive: true }) : [];
    expect(sobras.filter((s) => String(s).includes(".tar.gz"))).toEqual([]);
  });

  it("recusa versão do piloto numa loja do estável, e aceita numa do piloto", async () => {
    servidor.manifesto = manifestoDe({ canal: "piloto" });

    expect((await montar({ canal: "estavel" }).procurador.procurar()).ultimoErro).toMatch(/piloto/i);
    // O piloto procura o próprio manifesto.
    expect((await montar({ canal: "piloto" }).procurador.procurar()).disponivel?.versao).toBe("1.2.0");
  });

  it("recusa a versão que pede uma anterior à instalada", async () => {
    servidor.manifesto = manifestoDe({ versaoMinima: "1.1.0" });

    const estado = await montar({ instalada: "1.0.0" }).procurador.procurar();

    expect(estado.disponivel).toBeNull();
    expect(estado.ultimoErro).toMatch(/1\.1\.0/);
  });

  it("não volta a um manifesto mais antigo do que o já aceito", async () => {
    await montar().procurador.procurar();
    // Alguém serve de novo um manifesto antigo, mas autêntico, de uma versão que já foi retirada.
    servidor.manifesto = manifestoDe({ versao: "1.1.0", publicadaEm: "2027-01-05T12:00:00.000Z" });

    const estado = await montar().procurador.procurar();

    expect(estado.ultimoErro).toMatch(/anterior/i);
    // A versão boa continua disponível.
    expect(estado.disponivel?.versao).toBe("1.2.0");
  });

  it("sem internet, conta o que houve sem o detalhe técnico e mantém o que já estava baixado", async () => {
    await montar().procurador.procurar();
    servidor.fora = true;

    const estado = await montar().procurador.procurar();

    expect(estado.ultimoErro).toMatch(/internet|servidor de versões/i);
    expect(estado.ultimoErro).not.toMatch(/ECONNREFUSED|10\.0\.0\.1/);
    expect(estado.disponivel?.versao).toBe("1.2.0");
  });

  it("sem espaço em disco, não começa o download", async () => {
    const { procurador, pedidos } = montar({ livre: 10 });

    const estado = await procurador.procurar();

    expect(estado.ultimoErro).toMatch(/espaço/i);
    expect(pedidos.some((p) => p.endsWith(".tar.gz"))).toBe(false);
  });

  it("recusa pacote declarado grande demais", async () => {
    servidor.manifesto = manifestoDe({ arquivo: { nome: nomeDoPacote("1.2.0"), tamanho: 5 * 1024 ** 3, sha256: sha(CONTEUDO) } });

    const estado = await montar().procurador.procurar();

    expect(estado.ultimoErro).toMatch(/grande/i);
  });

  it("lembra do estado ao reiniciar o programa", async () => {
    await montar().procurador.procurar();

    const estado = await montar().procurador.estado();

    expect(estado.disponivel?.versao).toBe("1.2.0");
    expect(estado.ultimaProcura).toBe("2027-01-11T09:00:00.000Z");
  });

  it("estado corrompido é tratado como vazio, não como erro", async () => {
    await montar().procurador.procurar();
    writeFileSync(join(pasta, "estado.json"), "{ isto não é json");

    const estado = await montar().procurador.estado();

    expect(estado).toEqual({ ultimaProcura: null, ultimoErro: null, disponivel: null });
  });

  it("duas procuras ao mesmo tempo viram uma só", async () => {
    const { procurador, pedidos } = montar();

    await Promise.all([procurador.procurar(), procurador.procurar()]);

    expect(pedidos.filter((p) => p.endsWith("manifesto-estavel.json"))).toHaveLength(1);
  });

  it("guarda o pacote conferido só para leitura", async () => {
    await montar().procurador.procurar();

    const modo = statSync(join(pasta, "baixados", "1.2.0", "shine-pdv-1.2.0.tar.gz")).mode;
    // No Windows o Node só informa o bit de escrita; aqui basta que o dono não possa mais escrever.
    expect(modo & 0o200).toBe(0);
  });
});

describe("cópia guardada e estado (revisão de segurança do U3)", () => {
  const pastaDoPacote = () => join(pasta, "baixados", "1.2.0");

  it("manifesto que sumiu da pasta é regravado, em vez de a cópia ser dada como conferida", async () => {
    await montar().procurador.procurar();
    rmSync(join(pastaDoPacote(), "manifesto.json"));
    const { procurador, pedidos } = montar();

    await procurador.procurar();

    expect(pedidos.some((p) => p.endsWith(".tar.gz"))).toBe(true);
    expect(existsSync(join(pastaDoPacote(), "manifesto.json"))).toBe(true);
  });

  it("manifesto reassinado para o mesmo pacote vira a cópia guardada, com o texto novo", async () => {
    await montar().procurador.procurar();
    servidor.manifesto = manifestoDe({ mudancas: ["Texto novo"], obrigatoriaAte: "2027-03-01" });

    const estado = await montar().procurador.procurar();

    expect(estado.disponivel).toMatchObject({ mudancas: ["Texto novo"], obrigatoriaAte: "2027-03-01" });
    expect(JSON.parse(readFileSync(join(pastaDoPacote(), "manifesto.json"), "utf8")).mudancas).toEqual(["Texto novo"]);
  });

  it("uma montagem que falhou no meio não deixa pasta pela metade", async () => {
    servidor.conteudo = Buffer.from("pacote errado");
    await montar().procurador.procurar();

    expect(existsSync(pastaDoPacote())).toBe(false);
    expect(readdirSync(join(pasta, "baixados")).filter((n) => n.startsWith(".montagem"))).toEqual([]);
  });

  it("com o arquivo `aplicando` no lugar, a procura não mexe em nada", async () => {
    await montar().procurador.procurar();
    mkdirSync(join(pasta, "estado"), { recursive: true });
    writeFileSync(join(pasta, "estado", ARQUIVO_DE_TRAVA), "");
    const antes = readFileSync(join(pasta, "estado.json"), "utf8");
    servidor.manifesto = manifestoDe({ versao: "1.3.0", mudancas: ["Outra"] });
    const { procurador, pedidos } = montar({ instalada: "1.2.0" });

    const estado = await procurador.procurar();

    expect(pedidos).toEqual([]);
    // A 1.2.0 já está instalada: não se oferece, mas o que está guardado fica como estava.
    expect(estado.disponivel).toBeNull();
    expect(readFileSync(join(pasta, "estado.json"), "utf8")).toBe(antes);
    expect(existsSync(pastaDoPacote())).toBe(true);
  });

  it("estado ilegível é guardado para investigação, e a procura segue", async () => {
    await montar().procurador.procurar();
    writeFileSync(join(pasta, "estado.json"), "{ quebrado");

    await montar().procurador.procurar();

    expect(readFileSync(join(pasta, "estado.json.corrompido"), "utf8")).toBe("{ quebrado");
  });

  it("estado que não dá para ler (permissão) interrompe, sem gravar por cima da guarda", async () => {
    await montar().procurador.procurar();
    // Uma pasta no lugar do arquivo faz a leitura falhar com erro diferente de "não existe".
    rmSync(join(pasta, "estado.json"));
    mkdirSync(join(pasta, "estado.json"));

    const estado = await montar().procurador.procurar();

    expect(estado.ultimoErro).toMatch(/pasta das atualizações|problema do próprio PDV/);
    expect(statSync(join(pasta, "estado.json")).isDirectory()).toBe(true);
  });

  it("a guarda contra manifesto velho é de cada canal", async () => {
    servidor.manifesto = manifestoDe({ canal: "piloto", versao: "1.3.0", publicadaEm: "2027-01-20T12:00:00.000Z" });
    await montar({ canal: "piloto" }).procurador.procurar();
    // A loja volta para o estável, cujo último manifesto é mais antigo que o do piloto.
    servidor.manifesto = manifestoDe({ versao: "1.2.0", publicadaEm: "2027-01-10T12:00:00.000Z" });

    const estado = await montar({ canal: "estavel" }).procurador.procurar();

    expect(estado.ultimoErro).toBeNull();
    expect(estado.disponivel?.versao).toBe("1.2.0");
  });

  it("compara datas como datas, não como texto", async () => {
    servidor.manifesto = manifestoDe({ publicadaEm: "2027-01-10T12:00:00.500Z" });
    await montar().procurador.procurar();
    servidor.manifesto = manifestoDe({ publicadaEm: "2027-01-10T12:00:00Z" });

    // 12:00:00Z é anterior a 12:00:00.500Z; como texto ("Z" > ".") passaria.
    expect((await montar().procurador.procurar()).ultimoErro).toMatch(/anterior/i);
  });

  it("recusa data de publicação no futuro, que travaria a loja", async () => {
    servidor.manifesto = manifestoDe({ publicadaEm: "2030-01-01T00:00:00.000Z" });

    const estado = await montar().procurador.procurar();

    expect(estado.ultimoErro).toMatch(/futuro/i);
    expect(estado.disponivel).toBeNull();
  });

  it("erro que não é de rede não vira \"confira a internet\"", async () => {
    const { rede } = redeDeMentira(servidor);
    const procurador = criarProcurador({
      config: { base: BASE, canal: "estavel", pasta }, versaoInstalada: "1.0.0", chavePublica: chaves.publica,
      rede: { ...rede, arquivo: async () => { throw Object.assign(new Error("sem espaço"), { code: "ENOSPC" }); } },
      agora: () => new Date("2027-01-11T09:00:00.000Z"), espacoLivre: async () => 10 * 1024 ** 3,
    });

    expect((await procurador.procurar()).ultimoErro).toMatch(/sem espaço/i);
    const outro = criarProcurador({
      config: { base: BASE, canal: "estavel", pasta: join(pasta, "outra") }, versaoInstalada: "1.0.0", chavePublica: chaves.publica,
      rede: { ...rede, arquivo: async () => { throw Object.assign(new Error("negado"), { code: "EACCES" }); } },
      agora: () => new Date("2027-01-11T09:00:00.000Z"), espacoLivre: async () => 10 * 1024 ** 3,
    });
    expect((await outro.procurar()).ultimoErro).toMatch(/pasta das atualizações/);
    const estranho = criarProcurador({
      config: { base: BASE, canal: "estavel", pasta: join(pasta, "estranha") }, versaoInstalada: "1.0.0", chavePublica: chaves.publica,
      rede: { ...rede, arquivo: async () => { throw new TypeError("bug nosso"); } },
      agora: () => new Date("2027-01-11T09:00:00.000Z"), espacoLivre: async () => 10 * 1024 ** 3,
    });
    const { ultimoErro } = await estranho.procurar();
    expect(ultimoErro).toMatch(/problema do próprio PDV/);
    expect(ultimoErro).not.toMatch(/internet|bug nosso/);
  });

  it("só baixa se, depois do download, ainda couber a troca com backup", async () => {
    const { procurador, pedidos } = montar({ livre: 1000, necessario: 5000 });

    const estado = await procurador.procurar();

    expect(estado.ultimoErro).toMatch(/espaço/i);
    expect(pedidos.some((p) => p.endsWith(".tar.gz"))).toBe(false);
  });

  it("o pacote guardado que sumiu deixa de ser anunciado", async () => {
    await montar().procurador.procurar();
    rmSync(join(pasta, "baixados"), { recursive: true });

    expect((await montar().procurador.estado()).disponivel).toBeNull();
  });
});

describe("destino de um redirecionamento", () => {
  it.each([
    ["https://objects.githubusercontent.com/x", true],
    ["https://127.0.0.1/x", false],
    ["https://[::1]/x", false],
    ["https://192.168.0.10/x", false],
    ["https://localhost/x", false],
    ["https://servidor/x", false],
    ["https://impressora.local/x", false],
  ])("%s -> %s", (url, esperado) => expect(destinoPublico(new URL(url))).toBe(esperado));
});

describe("configuração da atualização", () => {
  it("sem endereço, a atualização fica desligada e a loja segue vendendo", () => {
    expect(configDaAtualizacao({})).toEqual({ config: null, problema: null });
  });

  it("aceita endereço https, com o canal e a pasta", () => {
    const { config } = configDaAtualizacao({ PDV_ATUALIZACAO_URL: `${BASE}/`, PDV_ATUALIZACAO_CANAL: "piloto", PDV_ATUALIZACAO_DIR: "C:\\ShinePDV\\atualizacao" });
    expect(config).toEqual({ base: BASE, canal: "piloto", pasta: "C:\\ShinePDV\\atualizacao" });
  });

  it("o canal padrão é o estável", () => {
    expect(configDaAtualizacao({ PDV_ATUALIZACAO_URL: BASE, PDV_ATUALIZACAO_DIR: "D:\\a" }).config?.canal).toBe("estavel");
  });

  it.each([
    ["http://versoes.exemplo.test/x", /https/i],
    ["https://usuario:senha@versoes.exemplo.test/x", /https/i],
    ["isto não é endereço", /endereço/i],
  ])("recusa endereço %s", (url, esperado) => {
    const r = configDaAtualizacao({ PDV_ATUALIZACAO_URL: url, PDV_ATUALIZACAO_DIR: "D:\\a" });
    expect(r.config).toBeNull();
    expect(r.problema).toMatch(esperado);
  });

  it("a pasta precisa ser um caminho completo e o endereço não leva parâmetros", () => {
    expect(configDaAtualizacao({ PDV_ATUALIZACAO_URL: BASE, PDV_ATUALIZACAO_DIR: "atualizacao" }).problema).toMatch(/caminho completo/);
    expect(configDaAtualizacao({ PDV_ATUALIZACAO_URL: `${BASE}?x=1`, PDV_ATUALIZACAO_DIR: "D:\\a" }).problema).toMatch(/parâmetros/);
  });

  it("exige a pasta e um canal conhecido", () => {
    expect(configDaAtualizacao({ PDV_ATUALIZACAO_URL: BASE }).problema).toMatch(/PDV_ATUALIZACAO_DIR/);
    expect(configDaAtualizacao({ PDV_ATUALIZACAO_URL: BASE, PDV_ATUALIZACAO_DIR: "D:\\a", PDV_ATUALIZACAO_CANAL: "beta" }).problema).toMatch(/canal/i);
  });
});

describe("condições para atualizar", () => {
  const livre = { turnoAberto: false, notasPendentes: 0, impressoesPendentes: 0, espacoLivre: 10 * 1024 ** 3, espacoNecessario: 1024 ** 3 };

  it("tudo em ordem: pode atualizar", () => {
    const { pode, itens } = avaliarCondicoes(livre);
    expect(pode).toBe(true);
    expect(itens.every((i) => i.ok)).toBe(true);
    expect(itens.map((i) => i.id)).toEqual(["turno", "notas", "impressao", "disco"]);
  });

  it("diz qual condição não foi atendida, em palavras de quem opera", () => {
    const r = avaliarCondicoes({ ...livre, turnoAberto: true, notasPendentes: 2, impressoesPendentes: 1, espacoLivre: 10 });
    expect(r.pode).toBe(false);
    const texto = (id: string) => r.itens.find((i) => i.id === id)!;
    expect(texto("turno")).toMatchObject({ ok: false, texto: expect.stringMatching(/turno/i) });
    expect(texto("notas")).toMatchObject({ ok: false, texto: expect.stringMatching(/2 notas/) });
    expect(texto("impressao")).toMatchObject({ ok: false, texto: expect.stringMatching(/1 comanda/) });
    expect(texto("disco")).toMatchObject({ ok: false, texto: expect.stringMatching(/espaço/i) });
  });

  it("uma só pendência já impede, e as outras continuam verdes", () => {
    const r = avaliarCondicoes({ ...livre, notasPendentes: 1 });
    expect(r.pode).toBe(false);
    expect(r.itens.filter((i) => !i.ok).map((i) => i.id)).toEqual(["notas"]);
    expect(r.itens.find((i) => i.id === "notas")!.texto).toMatch(/1 nota /);
  });
});

