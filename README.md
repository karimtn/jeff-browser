# Jeff Browser — agent de navigation web avec garde-fous

> **En bref (FR)** — Un agent Node.js qui navigue sur le web en 7 étapes de décision : chercher, choisir l'action, choisir la cible, **évaluer le risque**, vérifier, terminer, livrer. Toute action jugée risquée est **bloquée jusqu'à l'accord d'un humain**. Les décisions sont prises par un petit modèle open-source (Jeff, ~20–30 ms par décision) ; un LLM compatible OpenAI ne sert qu'à rédiger la réponse finale. Chaque décision s'affiche en direct dans un tableau de bord (probabilités des options, latences p50/p95, journal rejouable). Démo hors ligne : `npm run demo`, puis http://127.0.0.1:7799. Navigation réelle : pilote Playwright (`--driver playwright`).

## Live decision trace & stats dashboard

A zero-dependency workflow that shows a Jeff-driven agent **browsing in real time**:
every decision (with per-option probabilities), every action taken, and running
statistics land in a live dashboard over Server-Sent Events — no build step,
no npm install, no model required to see the whole workflow run.

```
                 ┌──────────────┐   decisions (~30ms each)   ┌─────────────────┐
   task ────────▶│  agent loop  │◀───────────────────────────│  Jeff backends  │
                 │              │                            │  rule | http |  │
                 │  7 decision  │                            │  local          │
                 │  nodes       │── actions ──▶ driver ─────▶┼─────────────────┤
                 └──────┬───────┘    (search / follow /      │  scripted |     │
                        │            extract / back)         │  playwright     │
                        ▼                                    └─────────────────┘
              journal (JSONL) ──▶ SSE server ──▶ live dashboard
              ~/.jeff/browser/sessions/          action feed · stats · sparklines
```

The loop mirrors JevLoop's idea: **Jeff decides, the LLM only writes.** Decision
nodes: `needsSearch` → `pickAction` → `pickTarget` → `gradeRisk` → (act) →
`stepOk` → `isDone`, then one generation call, then a `canDeliver` delivery gate.

## Run the demo (offline, works everywhere)

```bash
cd jeff-browser
npm run demo
# or:  node src/cli.js demo
```

Open **http://127.0.0.1:7799** — you'll see the session stream in live: search
decision, target picked (with probability bars), the page opening, risk graded,
done gate, the final answer drafted, and all statistics updating as it happens.

Other commands:

```bash
node src/cli.js run --task "compare JevLoop vs Jeff on latency" --serve   # custom task, live
node src/cli.js serve                                                     # dashboard only
node src/cli.js list
node src/cli.js replay --session <id> --serve                             # re-stream an old session
```

Sessions are stored as JSONL at `jeff-browser/sessions/<id>.jsonl` — one event
per line (`decision`, `action`, `model`, `run:start/end`, …), which is also what
a fresh dashboard replays when you open it mid-session.

## Swap in real Jeff (3 options)

| Backend | When | Setup |
|---|---|---|
| `--backend rule` (default) | offline demo / shape of the loop | nothing |
| `--backend http` | you already run `jeff-serve` | `uv run --no-default-groups jeff-serve` (from [`firelex/jeff`](https://github.com/firelex/jeff)), then `JEFF_BASE_URL=http://127.0.0.1:8765 node src/cli.js run --backend http --serve` |
| `--backend local` | transformers + torch on this machine | `pip install transformers torch` + `hf download mstrasser/Jeff-Qwen3.5-0.8B --local-dir models/Jeff-Qwen3.5-0.8B`, then `node src/cli.js run --backend local --serve` |

The HTTP backend speaks the Jev/Jeff System-1 wire protocol
(`POST /v1/systemone`, `{state, questions:{choice|noul|score}}`) — the same seam
JevLoop's decider uses, so swapping this loop's backend *or* pointing JevLoop at
Jeff are the same integration.

**Prefer `Jeff-Qwen3.5-0.8B` over `Jeff-Gemma4-E2B` here.** It's faster
(22ms vs 29ms on the same GPU), half the memory (1.7GB vs 9.3GB), runs on Mac
MLX, and accepts up to 254 options — Gemma4-E2B only picks reliably among ~26,
which is the cap the loop already imposes on `pickTarget` shortlists.

## Real web browsing

```bash
npm i playwright && npx playwright install chromium
node src/cli.js run --task "jeff decision model benchmarks" --driver playwright --serve
```

`src/drivers/playwright.js` implements the same driver interface as the
scripted one (search → links → open → extract → back), but against a real
browser via Playwright. Only the driver changes; loop, decisions, journal and
dashboard stay identical.

## Realtime view

`web/dashboard.html` (vanilla JS, `EventSource`) shows:

- **Left:** live feed — each decision with the top option probabilities as bars,
  chosen one highlighted, latency badge; each browser action with ✓/✗ and page
  URL; model writes.
- **Right:** statistics — decisions by kind, avg/p50/p95 decision latency,
  **decisions:model ratio**, est. tokens, wall clock, ask-human gates, latency &
  confidence sparklines, current page, and the chronological list of actions.

## Tune it

- `--steps N` — max loop steps (default 12).
- `--approve-risk` — auto-approve `gradeRisk=2` actions instead of blocking.
- `--port N`, `--name <id>` — dashboard port / explicit session id.
- Generator (the "write" step): default is an offline mock; set
  `GENERATOR_BASE_URL` (any OpenAI-compatible endpoint, e.g. Ollama
  `http://localhost:11434/v1`) + `GENERATOR_MODEL` to use a real writer LLM.

## Layout

```
src/
  cli.js              entry point (demo / serve / run / replay / list)
  loop.js             the browser-loop with the 7 decision nodes
  generate.js         write-step seam (mock by default, OpenAI-compatible opt-in)
  journal.js          JSONL journal + incremental Stats
  server.js           zero-dep SSE server (replay + live)
  backends/{index,rule,http,local}.js + local.py
  drivers/{scripted,playwright}.js
web/dashboard.html    the realtime dashboard (no framework, no build)
sessions/             JSONL event logs per session
```