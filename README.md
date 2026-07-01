<p align="center">
  <img src="docs/readme-hero.png" alt="agente-kilo — agente que se auto-valida" width="100%">
</p>

<h1 align="center">🤖 agente-kilo</h1>
<p align="center"><strong>Chat agentic pronto e compartilhável — num único arquivo, sem dependências.</strong></p>

<p align="center">
  <img alt="status" src="https://img.shields.io/badge/status-pronto-22D3EE?style=flat-square">
  <img alt="arquivo" src="https://img.shields.io/badge/arquivo-único-0E7490?style=flat-square">
  <img alt="deps" src="https://img.shields.io/badge/dependências-zero-success?style=flat-square">
  <img alt="stack" src="https://img.shields.io/badge/stack-Node.js-339933?logo=node.js&logoColor=white&style=flat-square">
  <img alt="IA" src="https://img.shields.io/badge/IA-ReAct%20%2B%20juiz-F59E0B?style=flat-square">
  <img alt="idioma" src="https://img.shields.io/badge/idioma-PT--BR-0B1E2D?style=flat-square">
</p>

> Um **agente autônomo** num único arquivo, sem dependências. Faz o que você pedir com a mesma qualidade deste trabalho (pesquisa → execução → **auto-validação** → auto-correção), mostra cada passo, e tem poder de **melhorar prompts**.
> **Basta zipar esta pasta e levar.** Roda em qualquer máquina com Node >= 18 + uma chave OpenAI.

## O que ele faz
- **Loop ReAct** com ferramentas (function-calling): pensa → age → observa → repete.
- **Auto-validação:** toda entrega passa por um *juiz* (LLM). Se ficar abaixo do gate (≥8/10), o agente **se corrige sozinho** com a crítica e reescreve.
- **Transparência total:** cada pensamento, chamada de ferramenta, observação e veredito aparece ao vivo no terminal.
- **Poder de melhoria:** comando `/melhorar` critica e reescreve qualquer prompt.
- **Ferramentas:** ler/escrever/listar arquivos, executar shell, buscar na web (sem chave), ler URL, melhorar prompt.

## Pré-requisitos
- Node.js >= 18 (testado em v22).
- `OPENAI_API_KEY` (a mesma que já está no seu ambiente).

## Como rodar
```powershell
cd C:\1Repos\agente-kilo

# confirme a chave (já deve estar definida)
echo $env:OPENAI_API_KEY

# chat interativo
node agente.mjs

# OU tarefa única (uma rodada e sai)
node agente.mjs "crie um arquivo ideias.txt com 5 ideias de micro-SaaS de IA e liste a pasta"
```

### No chat
```
❯ escreva um README curto para um projeto de agentes MCP e salve em teste.md
❯ /melhorar escreva um texto sobre ia              (critica e reescreve o prompt)
❯ /ajuda
❯ /sair
```

## Configuração (variáveis opcionais)
| Var | Default | O que controla |
|-----|---------|----------------|
| `OPENAI_API_KEY` | — | **obrigatória** |
| `KILO_MODEL` | `gpt-4o-mini` | modelo do agente (barato/rápido) |
| `KILO_JUDGE_MODEL` | `gpt-4o` | modelo do juiz de validação |
| `KILO_GATE` | `8` | nota mínima para aprovar (0–10) |
| `KILO_MAX_ITER` | `14` | máximo de passos ReAct por tarefa |

```powershell
$env:KILO_MODEL="gpt-4o"          # agente mais forte
$env:KILO_GATE="9"                # mais rigoroso
```

## Como é o fluxo (exemplo real de saída)
```
🧭 [TAREFA] crie resumo.txt com 3 bullets sobre gatos e liste a pasta
🤔 [iter 1] pensando…
🔧 [TOOL] escrever_arquivo({"caminho":"resumo.txt","conteudo":"…"})
👁️ [OBS] {"ok":true,"caminho":"…","bytes":142}
💬 [agente] Criei o arquivo. Agora listo a pasta.
🔧 [TOOL] listar_arquivos({"pasta":"."})
👁️ [OBS] {"itens":[{"nome":"resumo.txt","tipo":"arquivo"},…]}
💬 [agente] Pronto! resumo.txt criado com 3 bullets…
🧪 [JUIZ] score=9/10 — cumpre a tarefa por completo
✅ [GATE] aprovado (>=8). Entregue.
```

## Por que é "validado"
A mesma tese dos posts: **LLMs não quebram, derivam.** O juiz transforma "pareceu bom" numa nota que bloqueia entregas fracas. O loop de correção fecha o cerco. É o harness engessado num app.

## Compartilhar
1. Zip a pasta `agente-kilo` (só `agente.mjs` + `README.md` bastam; `.gitignore` é opcional).
2. Em outra máquina: descompacte, `node agente.mjs`, defina `OPENAI_API_KEY`.
3. Pronto. Sem `npm install`.

## Segurança
- A ferramenta `executar` roda shell — o agente decide o comando. Rode em ambiente confiável / diretório isolado.
- A chave é lida do ambiente, nunca gravada em arquivo.
- Busca web usa APIs públicas (DuckDuckGo/Wikipedia), sem chave própria.

## Limites honestos (POC)
- Sem memória entre sessões (cada tarefa é isolada — proposital, pra não virar attack surface, vide post #05 😉).
- Busca web é sumarizada; para fontes específicas, use `ler_url` na URL exata.
- Não substitui revisão humana em produção — é um copiloto agentic.
