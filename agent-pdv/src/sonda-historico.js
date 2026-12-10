#!/usr/bin/env node
// SONDA SOMENTE LEITURA do histórico do Agile PDV.
//
// Entra no AgileReport, baixa o faturamento e os meios de pagamento de cada mês pedido e IMPRIME o que o ERP gravaria
// (vendas do Salão por turno sem serviço, clientes por turno, serviço, forma de pagamento), comparando com uma referência.
// NÃO chama o backend e NÃO grava nada: só lê o Agile e escreve na tela. Serve para responder, antes de qualquer
// backfill, "o Agile ainda tem esse período?" e "os números batem com os do fechamento de caixa?".
//
// Uso (na PDVTOUCH, onde está o config.json do agente):
//   node C:\PateoAgent\src\sonda-historico.js --ano=2026 --meses=9      → confere a sonda contra o ERP (deve bater)
//   node C:\PateoAgent\src\sonda-historico.js --ano=2025                → os 12 meses de 2025
//   node C:\PateoAgent\src\sonda-historico.js --ano=2025 --meses=1,2,3  → só alguns meses
//
// A regra de agregação é a do sync do ERP (agile-sync.service): só venda RECEBIDA; venda = vl_total − serviço do turno
// (o ERP grava vl_total com serviço e subtrai o serviço depois); almoço = turno "ALMOÇO…", jantar = "JANTAR…/NOITE…";
// clientes = qtd_pessoas. Se o CSV trouxer a coluna modo_venda, só "mesa" entra (o resto é mostrado à parte).

import path from "node:path";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { loadConfig } from "./config.js";
import { AgileClient } from "./agile-client.js";

// Referências para comparar, por ano e mês: [almoço, jantar, clientes almoço, clientes jantar] (vendas sem serviço).
// NÃO ficam no código (o repositório é público): são lidas de C:\PateoAgent\referencia-sonda.json, só na máquina.
// Formato: { "referencia": { "2025": { "1": [0, 0, 0, 0], ... } }, "fonte": { "2025": "de onde vieram os números" } }.
// Sem o arquivo, a sonda roda igual e só não compara ("Sem referência para este mês").
const ARQUIVO_DE_REFERENCIA = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "referencia-sonda.json");
const { referencia: REFERENCIA = {}, fonte: FONTE_DA_REFERENCIA = {} } = JSON.parse(
  await readFile(ARQUIVO_DE_REFERENCIA, "utf-8").catch(() => "{}")
);

const LIMITE_DE_DIFERENCA = 0.02; // 2%: acima disso o mês é marcado para conferir

const semAcento = (s) => String(s ?? "").normalize("NFD").replace(/\p{Diacritic}/gu, "").trim();

function parseArgs(argv) {
  const args = {};
  for (const arg of argv) {
    const m = arg.match(/^--(\w+)=(.+)$/);
    if (m) args[m[1]] = m[2];
  }
  return args;
}

function dinheiro(v) {
  if (!v || String(v).trim() === "") return 0;
  const n = Number(String(v).replace(/\./g, "").replace(",", "."));
  return Number.isFinite(n) ? n : 0;
}

/** CSV do AgileReport: separador ";", valores entre aspas. Devolve objetos por nome de coluna. */
export function lerCsv(texto) {
  const linhas = String(texto ?? "").split(/\r?\n/).filter((l) => l.trim().length > 0);
  if (linhas.length === 0) return [];
  const cabecalho = linhas[0].split(";").map((c) => c.replace(/^"|"$/g, "").trim());
  return linhas.slice(1).map((linha) => {
    const celulas = linha.split(";").map((c) => c.replace(/^"|"$/g, "").trim());
    return Object.fromEntries(cabecalho.map((nome, i) => [nome, celulas[i] ?? ""]));
  });
}

function turnoDe(turno) {
  const n = semAcento(turno).toUpperCase();
  if (n.startsWith("ALMOC")) return "almoco";
  if (n.startsWith("JANTAR") || n.startsWith("NOITE")) return "jantar";
  return "outro";
}

/** Agrega as linhas do faturamento de UM mês como o sync do ERP faz. Função pura (testável sem o Agile). */
export function agregarMes(linhas) {
  const porVenda = new Map(); // o export do Agile às vezes duplica por nrseqvenda: fica uma por venda
  const situacoes = {};
  const turnos = {};
  const modos = {};
  for (const l of linhas) {
    situacoes[l.situacao_da_venda] = (situacoes[l.situacao_da_venda] ?? 0) + 1;
    turnos[l.turno] = (turnos[l.turno] ?? 0) + 1;
    if (l.modo_venda !== undefined) modos[l.modo_venda || "(vazio)"] = (modos[l.modo_venda || "(vazio)"] ?? 0) + 1;
    if (l.situacao_da_venda !== "RECEBIDA") continue;
    // Só mesa conta como Salão. Sem a coluna, o ERP também trata tudo como mesa.
    if (l.modo_venda !== undefined && semAcento(l.modo_venda || "mesa").toLowerCase() !== "mesa") continue;
    porVenda.set(l.nrseqvenda, l);
  }

  const r = { dias: new Set(), almoco: 0, jantar: 0, clientesAlmoco: 0, clientesJantar: 0, servico: 0, vendas: 0, outroTurno: 0 };
  for (const v of porVenda.values()) {
    const total = dinheiro(v.vl_total);
    const servico = dinheiro(v.vl_servico_inf);
    const pessoas = Math.trunc(Number(String(v.qtd_pessoas ?? "0").replace(",", ".")) || 0);
    r.dias.add(v.dt_movimento);
    r.vendas += 1;
    r.servico += servico;
    const t = turnoDe(v.turno);
    if (t === "almoco") { r.almoco += total - servico; r.clientesAlmoco += pessoas; }
    else if (t === "jantar") { r.jantar += total - servico; r.clientesJantar += pessoas; }
    else r.outroTurno += total;
  }
  return { ...r, dias: r.dias.size, situacoes, turnos, modos, duplicadas: linhas.filter((l) => l.situacao_da_venda === "RECEBIDA").length - porVenda.size };
}

/** Soma os meios de pagamento das vendas recebidas (por nome do meio, como o Agile informa). */
export function agregarMeios(linhas) {
  const porMeio = {};
  const vistos = new Set();
  for (const l of linhas) {
    if (l.situacao_da_venda !== "RECEBIDA") continue;
    if (l.modo_venda !== undefined && semAcento(l.modo_venda || "mesa").toLowerCase() !== "mesa") continue;
    const chave = `${l.nrseqvenda}|${l.nrseqpgto}`;
    if (vistos.has(chave)) continue;
    vistos.add(chave);
    porMeio[l.meio_pagamento] = (porMeio[l.meio_pagamento] ?? 0) + dinheiro(l.vl_recebido);
  }
  return porMeio;
}

const reais = (n) => n.toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const pct = (a, b) => (b > 0 ? `${a / b - 1 >= 0 ? "+" : ""}${((a / b - 1) * 100).toFixed(1)}%` : "—");

function ultimoDia(ano, mes) {
  return new Date(ano, mes, 0).getDate();
}
const iso = (ano, mes, dia) => `${ano}-${String(mes).padStart(2, "0")}-${String(dia).padStart(2, "0")}`;

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const ano = Number(args.ano ?? 2025);
  const meses = args.meses ? args.meses.split(",").map(Number).filter((m) => m >= 1 && m <= 12) : Array.from({ length: 12 }, (_, i) => i + 1);
  const referencia = REFERENCIA[ano] ?? {};

  const { config, path: caminho } = await loadConfig();
  console.log(`Sonda SOMENTE LEITURA do Agile — ${ano}, meses ${meses.join(",")}. Config: ${caminho}. Nada é enviado ao ERP.`);
  const agile = new AgileClient(config.agileReport);
  await agile.login();

  const resumo = [];
  for (const mes of meses) {
    const inicio = iso(ano, mes, 1);
    const fim = iso(ano, mes, ultimoDia(ano, mes));
    console.log(`\n=== ${String(mes).padStart(2, "0")}/${ano} (${inicio} a ${fim}) ===`);
    let faturamento;
    let meios;
    try {
      faturamento = lerCsv(await agile.downloadCsv("faturamento", inicio, fim));
      meios = lerCsv(await agile.downloadCsv("meios", inicio, fim));
    } catch (e) {
      console.log(`  FALHA ao baixar: ${e.message}`);
      resumo.push({ mes, status: "falha" });
      continue;
    }
    if (faturamento.length === 0) {
      console.log("  O Agile NÃO devolveu nenhuma venda para este mês (período sem dados ou fora da retenção).");
      resumo.push({ mes, status: "vazio" });
      continue;
    }
    const a = agregarMes(faturamento);
    const vendasTotais = a.almoco + a.jantar;
    console.log(`  Linhas no CSV: ${faturamento.length} · vendas recebidas: ${a.vendas} (duplicadas ignoradas: ${a.duplicadas}) · dias com venda: ${a.dias}`);
    console.log(`  Situações: ${JSON.stringify(a.situacoes)} · Turnos: ${JSON.stringify(a.turnos)}${Object.keys(a.modos).length ? ` · Modos de venda: ${JSON.stringify(a.modos)}` : " · (CSV sem coluna modo_venda)"}`);
    console.log(`  Almoço R$ ${reais(a.almoco)} (${a.clientesAlmoco} cl.) · Jantar R$ ${reais(a.jantar)} (${a.clientesJantar} cl.) · Serviço R$ ${reais(a.servico)}${a.outroTurno ? ` · FORA de almoço/jantar: R$ ${reais(a.outroTurno)}` : ""}`);

    const totalMeios = Object.values(agregarMeios(meios)).reduce((s, v) => s + v, 0);
    const porMeio = Object.entries(agregarMeios(meios)).sort((x, y) => y[1] - x[1]);
    console.log(`  Formas de pagamento: ${porMeio.map(([nome, valor]) => `${nome} ${totalMeios > 0 ? ((valor / totalMeios) * 100).toFixed(1) : 0}%`).join(" · ") || "—"}`);

    const ref = referencia[mes];
    let marca = "";
    if (ref) {
      const refVendas = ref[0] + ref[1];
      const refClientes = ref[2] + ref[3];
      const dif = refVendas > 0 ? Math.abs(vendasTotais / refVendas - 1) : 1;
      marca = dif > LIMITE_DE_DIFERENCA ? "  <<< CONFERIR" : "";
      console.log(`  Contra ${FONTE_DA_REFERENCIA[ano] ?? "referência"}: vendas R$ ${reais(vendasTotais)} × R$ ${reais(refVendas)} (${pct(vendasTotais, refVendas)}) · clientes ${a.clientesAlmoco + a.clientesJantar} × ${refClientes} (${pct(a.clientesAlmoco + a.clientesJantar, refClientes)})${marca}`);
    } else {
      console.log("  Sem referência para este mês.");
    }
    resumo.push({ mes, status: "ok", vendas: vendasTotais, dias: a.dias, conferir: marca !== "" });
  }

  console.log("\n=== RESUMO ===");
  for (const r of resumo) {
    console.log(`  ${String(r.mes).padStart(2, "0")}/${ano}: ${r.status === "ok" ? `R$ ${reais(r.vendas)} em ${r.dias} dia(s)${r.conferir ? "  <<< CONFERIR" : ""}` : r.status}`);
  }
  const comDados = resumo.filter((r) => r.status === "ok").length;
  console.log(`\n${comDados} de ${resumo.length} mês(es) com dados no Agile. Nada foi gravado.`);
}

// Só roda quando chamado direto (o import para teste não dispara o Agile).
if (process.argv[1] && /sonda-historico\.js$/.test(process.argv[1].replace(/\\/g, "/"))) {
  main().catch((e) => {
    console.error(`Erro: ${e.message}`);
    process.exit(1);
  });
}