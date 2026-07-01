#!/usr/bin/env node
// agente-kilo — chat agentic auto-contido, testado e compartilhável.
// ReAct (function-calling) + ferramentas + juiz de auto-validação + auto-correção.
// Sem dependências. Node >= 18. Só precisa de OPENAI_API_KEY.
//
// USO:
//   $env:OPENAI_API_KEY="sk-proj-..."
//   node agente.mjs                  # chat interativo
//   node agente.mjs "faça X"         # tarefa única (uma rodada)
//
// Comandos no chat:
//   /melhorar <texto de prompt>   -> critica e reescreve um prompt (poder de melhoria)
//   /ajuda                        -> ajuda
//   /sair                         -> sair
import { createInterface } from "node:readline";
import { readFileSync, writeFileSync, readdirSync, existsSync, statSync } from "node:fs";
import { execSync } from "node:child_process";
import { join, resolve, isAbsolute } from "node:path";

const KEY = process.env.OPENAI_API_KEY;
const MODEL = process.env.EVAL_AGENT_MODEL || process.env.KILO_MODEL || "gpt-4o-mini";
const JUDGE_MODEL = process.env.KILO_JUDGE_MODEL || "gpt-4o";
const MAX_ITER = parseInt(process.env.KILO_MAX_ITER || "14", 10);
const GATE = parseInt(process.env.KILO_GATE || "8", 10); // score de validação (0-10)

const C = { d: "\x1b[0m", c: "\x1b[36m", y: "\x1b[33m", g: "\x1b[32m", r: "\x1b[31m", b: "\x1b[2m", m: "\x1b[35m" };
const log = (icon, tag, msg, color = C.c) => console.log(`${color}${icon} [${tag}]${C.d} ${msg}`);
const die = (m) => { console.error(`${C.r}ERRO:${C.d} ${m}`); process.exit(1); };
if (!KEY) die("Defina OPENAI_API_KEY.\n  PowerShell: $env:OPENAI_API_KEY=\"sk-proj-...\"");

// ───────────────────────── Ferramentas ─────────────────────────
function safePath(p) { return isAbsolute(p) ? p : resolve(process.cwd(), p); }

function t_ler_arquivo({ caminho }) {
  const p = safePath(caminho);
  if (!existsSync(p)) return { erro: "arquivo não encontrado" };
  const s = readFileSync(p, "utf8");
  return { caminho: p, conteudo: s.length > 12000 ? s.slice(0, 12000) + "\n…[truncado]" : s };
}
function t_escrever_arquivo({ caminho, conteudo }) {
  const p = safePath(caminho);
  writeFileSync(p, conteudo, "utf8");
  return { ok: true, caminho: p, bytes: Buffer.byteLength(conteudo) };
}
function t_listar_arquivos({ pasta = "." }) {
  const p = safePath(pasta);
  if (!existsSync(p)) return { erro: "pasta não encontrada" };
  const itens = readdirSync(p).map((n) => {
    try { return { nome: n, tipo: statSync(join(p, n)).isDirectory() ? "pasta" : "arquivo" }; } catch { return { nome: n, tipo: "?" }; }
  });
  return { pasta: p, itens };
}
function t_executar({ comando, cwd }) {
  try {
    const out = execSync(comando, { encoding: "utf8", maxBuffer: 10 * 1024 * 1024, timeout: 60000, cwd: cwd ? safePath(cwd) : process.cwd() });
    return { exitCode: 0, stdout: (out || "").slice(0, 8000) };
  } catch (e) {
    return { exitCode: e.status ?? 1, stdout: (e.stdout || "").slice(0, 4000), stderr: (e.stderr || "").slice(0, 2000) };
  }
}
async function t_buscar_web({ consulta }) {
  // DuckDuckGo Instant Answer API (sem chave)
  const url = `https://api.duckduckgo.com/?q=${encodeURIComponent(consulta)}&format=json&no_html=1&skip_disambig=1&t=agente-kilo`;
  const r = await fetch(url);
  const j = await r.json().catch(() => ({}));
  const res = [];
  if (j.AbstractText) res.push({ titulo: j.Heading, trecho: j.AbstractText, url: j.AbstractURL });
  for (const t of (j.RelatedTopics || [])) {
    if (t.Text) res.push({ titulo: t.Text.split(" - ")[0].slice(0, 80), trecho: t.Text, url: t.FirstURL });
    if (res.length >= 6) break;
  }
  // fallback Wikipedia (pt)
  if (res.length < 2) {
    try {
      const wu = `https://pt.wikipedia.org/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(consulta)}&format=json&srlimit=4`;
      const wj = await (await fetch(wu)).json();
      for (const s of (wj.query?.search || [])) res.push({ titulo: s.title, trecho: s.snippet.replace(/<[^>]+>/g, ""), url: "https://pt.wikipedia.org/?curid=" + s.pageid });
    } catch {}
  }
  return res.length ? { resultados: res } : { resultados: [], aviso: "sem resultados diretos; tente ler_url numa fonte específica" };
}
async function t_ler_url({ url }) {
  const r = await fetch(url, { headers: { "User-Agent": "agente-kilo/0.1" } });
  const html = await r.text();
  const texto = html.replace(/<script[\s\S]*?<\/script>/gi, " ").replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ").replace(/\s+/g, " ").trim();
  return { url, texto: texto.slice(0, 10000) };
}
async function t_melhorar_prompt({ prompt }) {
  // meta-ferramenta: crítica + reescrita de prompt
  const r = await chatRaw(JUDGE_MODEL, [
    { role: "system", content: "Você é um especialista em engenharia de prompts. Recebe um prompt e devolve uma crítica curta + uma versão melhorada. Responda APENAS JSON: {\"problemas\":[\"...\"],\"prompt_melhorado\":\"...\"}." },
    { role: "user", content: `Prompt:\n${prompt}` },
  ], { json: true });
  const txt = r.choices[0].message.content;
  try { return JSON.parse(txt); } catch { return { problemas: [], prompt_melhorado: txt }; }
}

const TOOLS = [
  { type: "function", function: { name: "ler_arquivo", description: "Lê o conteúdo de um arquivo de texto.", parameters: { type: "object", properties: { caminho: { type: "string", description: "caminho do arquivo" } }, required: ["caminho"] } } },
  { type: "function", function: { name: "escrever_arquivo", description: "Cria/sobrescreve um arquivo com o conteúdo dado.", parameters: { type: "object", properties: { caminho: { type: "string" }, conteudo: { type: "string" } }, required: ["caminho", "conteudo"] } } },
  { type: "function", function: { name: "listar_arquivos", description: "Lista arquivos e pastas de um diretório.", parameters: { type: "object", properties: { pasta: { type: "string" } } } } },
  { type: "function", function: { name: "executar", description: "Executa um comando no shell (PowerShell/Windows). Use com critério.", parameters: { type: "object", properties: { comando: { type: "string" }, cwd: { type: "string" } }, required: ["comando"] } } },
  { type: "function", function: { name: "buscar_web", description: "Busca na web (sem chave) e retorna títulos + trechos + URLs.", parameters: { type: "object", properties: { consulta: { type: "string" } }, required: ["consulta"] } } },
  { type: "function", function: { name: "ler_url", description: "Baixa uma URL e devolve o texto limpo (sem HTML).", parameters: { type: "object", properties: { url: { type: "string" } }, required: ["url"] } } },
  { type: "function", function: { name: "melhorar_prompt", description: "Critica e reescreve um prompt para deixá-lo mais eficaz.", parameters: { type: "object", properties: { prompt: { type: "string" } }, required: ["prompt"] } } },
];
const DISPATCH = { ler_arquivo: t_ler_arquivo, escrever_arquivo: t_escrever_arquivo, listar_arquivos: t_listar_arquivos, executar: t_executar, buscar_web: t_buscar_web, ler_url: t_ler_url, melhorar_prompt: t_melhorar_prompt };

// ───────────────────────── LLM ─────────────────────────
async function chatRaw(model, messages, opts = {}) {
  const body = { model, messages, temperature: 0.3 };
  if (opts.tools) body.tools = opts.tools;
  if (opts.json) body.response_format = { type: "json_object" };
  const r = await fetch("https://api.openai.com/v1/chat/completions", {
    method: "POST", headers: { Authorization: `Bearer ${KEY}`, "Content-Type": "application/json" }, body: JSON.stringify(body),
  });
  const j = await r.json();
  if (!r.ok) die(`OpenAI ${r.status}: ${j?.error?.message || JSON.stringify(j).slice(0, 300)}`);
  return j;
}

const SYSTEM = `Você é o agente-kilo, um agente autônomo que resolve tarefas do usuário com qualidade profissional. Pense em passos (ReAct): use as ferramentas para investigar, criar arquivos, buscar na web e executar comandos conforme necessário.
Princípios:
- Sempre que criar um entregável (texto, código, arquivo, relatório), verifique a qualidade antes de finalizar.
- Seja transparente: comente brevemente o que está fazendo antes/finalizando.
- Trabalhe no diretório atual por padrão.
- Não finalize sem entregar o que foi pedido de forma completa e correta.`;

// ───────────────────────── Loop agentic ─────────────────────────
async function rodarAgente(tarefa, { validar = true } = {}) {
  const messages = [
    { role: "system", content: SYSTEM },
    { role: "user", content: tarefa },
  ];
  log("🧭", "TAREFA", tarefa, C.y);

  for (let iter = 1; iter <= MAX_ITER; iter++) {
    log("🤔", `iter ${iter}`, "pensando…", C.b);
    const resp = await chatRaw(MODEL, messages, { tools: TOOLS });
    const msg = resp.choices[0].message;
    messages.push(msg);

    // mostra texto do assistente
    if (msg.content) log("💬", "agente", msg.content, C.g);

    const calls = msg.tool_calls || [];
    if (!calls.length) {
      // finalizou — auto-validação
      if (!validar) return { ok: true, resposta: msg.content };
      const verdict = await julgar(tarefa, msg.content);
      log("🧪", "JUIZ", `score=${verdict.score}/10 — ${verdict.razao}`, verdict.score >= GATE ? C.g : C.y);
      if (verdict.score >= GATE) { log("✅", "GATE", `aprovado (>=${GATE}). Entregue.`, C.g); return { ok: true, resposta: msg.content, score: verdict.score }; }
      log("🔁", "CORREÇÃO", `abaixo do gate. Reescrevendo com a crítica…`, C.y);
      messages.push({ role: "user", content: `Sua entrega foi avaliada em ${verdict.score}/10. Crítica: ${verdict.razao}. Melhore e entregue novamente.` });
      continue;
    }

    // executa tools
    for (const call of calls) {
      const fn = call.function.name;
      let args = {};
      try { args = JSON.parse(call.function.arguments || "{}"); } catch {}
      const pretty = fn + "(" + JSON.stringify(args).slice(0, 160) + ")";
      log("🔧", "TOOL", pretty, C.m);
      try {
        const result = await DISPATCH[fn](args);
        const resumo = JSON.stringify(result).slice(0, 500);
        log("👁️", "OBS", resumo + (JSON.stringify(result).length > 500 ? " …" : ""), C.b);
        messages.push({ role: "tool", tool_call_id: call.id, name: fn, content: JSON.stringify(result) });
      } catch (e) {
        log("⚠️", "ERRO", `${fn}: ${e.message}`, C.r);
        messages.push({ role: "tool", tool_call_id: call.id, name: fn, content: JSON.stringify({ erro: e.message }) });
      }
    }
  }
  log("🛑", "LIMITE", `atingido ${MAX_ITER} iterações sem finalizar.`, C.r);
  return { ok: false, erro: "limite de iterações" };
}

async function julgar(tarefa, resposta) {
  const r = await chatRaw(JUDGE_MODEL, [
    { role: "system", content: `Você é um juiz rigoroso de qualidade. Avalie se a RESPOSTA cumpre a TAREFA completamente e com qualidade profissional. Responda APENAS JSON: {"score":<0-10>, "razao":"<uma frase: o que faltou ou por que está bom>"}. 10=perfeito e completo; <7=faltou algo importante.` },
    { role: "user", content: `TAREFA:\n${tarefa}\n\nRESPOSTA DO AGENTE:\n${resposta}` },
  ], { json: true });
  try { return JSON.parse(r.choices[0].message.content); } catch { return { score: 7, razao: "juiz retornou formato inválido" }; }
}

// ───────────────────────── CLI ─────────────────────────
function ajuda() {
  console.log(`${C.c}agente-kilo${C.d} — digite sua tarefa e ENTER.
  /melhorar <prompt>   critica e reescreve um prompt
  /ajuda               esta ajuda
  /sair                sair
Ferramentas: ler/escrever/listar arquivos, executar shell, buscar_web, ler_url, melhorar_prompt.
O agente se auto-valida (juiz, gate>=${GATE}) e se corrige.`);
}

async function linha(cmd) {
  const s = cmd.trim();
  if (!s) return;
  if (s === "/sair" || s === "/exit") process.exit(0);
  if (s === "/ajuda" || s === "/help") return ajuda();
  if (s.startsWith("/melhorar ")) {
    const prompt = s.slice("/melhorar ".length);
    log("✨", "MELHORAR-PROMPT", `analisando…`, C.m);
    const r = await t_melhorar_prompt({ prompt });
    console.log(`${C.g}Problemas:${C.d}\n${(r.problemas || []).map((p) => "  • " + p).join("\n") || "  (nenhum crítico)"}`);
    console.log(`\n${C.g}Prompt melhorado:${C.d}\n${r.prompt_melhorado}\n`);
    return;
  }
  await rodarAgente(s);
}

(async () => {
  console.log(`${C.c}══════ agente-kilo ══════${C.d}`);
  console.log(`modelo: ${MODEL} | juiz: ${JUDGE_MODEL} | gate>=${GATE} | max-iter=${MAX_ITER}`);
  if (!KEY) die("sem OPENAI_API_KEY");

  // tarefa única por argumento
  const argTask = process.argv.slice(2).join(" ").trim();
  if (argTask) { await linha(argTask); return; }

  ajuda();
  const rl = createInterface({ input: process.stdin, output: process.stdout, terminal: true });
  rl.setPrompt(`${C.c}❯${C.d} `);
  rl.prompt();
  rl.on("line", async (line) => { try { await linha(line); } catch (e) { log("⚠️", "ERRO", e.message, C.r); } rl.prompt(); });
  rl.on("close", () => { console.log(); process.exit(0); });
})();
