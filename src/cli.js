#!/usr/bin/env node
// CLI entry points:
//   node src/cli.js demo                          live offline demo (scripted + rule + serve on :7799)
//   node src/cli.js serve                         dashboard only, waiting for a session
//   node src/cli.js run --task "..." [--serve]    one session; --serve streams it live to the dashboard
//   node src/cli.js replay --session <id> [--serve]
//   node src/cli.js list
//
// Backends:  --backend rule | http | local      (default rule)
// Drivers:   --driver scripted | playwright     (default scripted)
// Real model: `uv run jeff-serve` then --backend http, or --backend local with a
// downloaded checkpoint — see README "Swap in real Jeff".

import { createBackend } from './backends/index.js';
import { createScriptedDriver } from './drivers/scripted.js';
import { createPlaywrightDriver } from './drivers/playwright.js';
import { createGenerator } from './generate.js';
import { runSession } from './loop.js';
import { createJournal, newSessionId, readJournal, listSessions, Stats, SESSIONS_DIR } from './journal.js';
import { createLiveServer } from './server.js';
import { join } from 'node:path';

const FLAGS = parseArgs(process.argv.slice(2));

async function main() {
  const cmd = FLAGS._[0] || 'demo';

  if (cmd === 'serve') {
    const live = createLiveServer({ port: num(FLAGS.port, 7799) });
    await live.start();
    console.log(`dashboard: http://127.0.0.1:${live.address().port}`);
    console.log(`start a run in another terminal:  node src/cli.js run --task "..." --serve`);
    return keepAlive();
  }

  if (cmd === 'replay') {
    const id = FLAGS.session || FLAGS._[1];
    if (!id) throw die('replay needs --session <id>');
    const journal = { id, path: sessionsPath(id) };
    if (FLAGS.serve !== undefined) {
      const live = createLiveServer({ port: num(FLAGS.port, 7799), journal });
      await live.start();
      console.log(`replaying ${id} → http://127.0.0.1:${live.address().port}`);
      await delay(300);
      keepAlive();
    }
    printStats(readJournal(id));
    return;
  }

  if (cmd === 'run' || cmd === 'demo') {
    const task =
      FLAGS.task ||
      FLAGS._.slice(1).join(' ') ||
      'which open source decision models run fastest locally for agent loops?';
    const serve = FLAGS.serve !== undefined || cmd === 'demo';
    return runTask(task, serve);
  }

  if (cmd === 'list') {
    console.table(listSessions());
    return;
  }

  throw die(`unknown command "${cmd}"`);
}

async function runTask(task, serve) {
  const backend = createBackend(FLAGS.backend || 'rule');
  const driverName = FLAGS.driver || 'scripted';
  const driver = driverName === 'playwright' ? createPlaywrightDriver() : createScriptedDriver();
  const generator = createGenerator();

  const id = FLAGS.name || newSessionId();
  const journal = createJournal(id);

  let live = null;
  if (serve) {
    live = createLiveServer({ port: num(FLAGS.port, 7799), journal });
    await live.start();
    console.log(`\n📡 live dashboard → http://127.0.0.1:${live.address().port}`);
    await delay(400);
  }

  const { answer } = await runSession({
    task,
    driver,
    backend,
    generator,
    bus: live ? live.bus : null,
    journal,
    maxSteps: num(FLAGS.steps, 12),
    approveRisk: FLAGS['approve-risk'] !== undefined,
  });

  await driver.close().catch(() => {});
  printStats(readJournal(id), { task, answerLength: (answer || '').length });

  if (live) {
    console.log(`\nsession ${id} streamed. Ctrl+C to stop the dashboard.`);
    keepAlive();
  }
}

// ---------------- tiny helpers ----------------

function printStats(events, extra = {}) {
  const s = new Stats();
  for (const e of events) s.push(e);
  const g = s.get();
  console.log('\n════════ session summary ════════');
  console.log(`task        ${g.task}`);
  console.log(`backend     ${g.backend}   ·   driver ${g.driver}`);
  console.log(`decisions   ${g.decisions}   (choice ${g.byKind.choice ?? 0} · noul ${g.byKind.noul ?? 0} · score ${g.byKind.score ?? 0})`);
  console.log(`latency     avg ${g.latency.avg}ms · p50 ${g.latency.p50}ms · p95 ${g.latency.p95}ms · sum ${g.latency.decisionMs}ms`);
  console.log(`model calls ${g.modelCalls} (${g.modelMs}ms, ~${g.estTokensOut} out tokens)`);
  console.log(`ratios      decisions:model = ${g.ratio}:1   ·   actions ${g.actCount} of ${g.steps} steps`);
  console.log(`wall clock  ${(g.wallMs / 1000).toFixed(1)}s   ·   last page: ${String(g.currentTitle || g.currentUrl).slice(0, 60)}`);
  console.log('\n── actions taken ──');
  for (const a of g.actions) {
    console.log(`  step ${String(a.step).padStart(2)}  ${a.ok ? '✓' : '✗'} ${String(a.action).padEnd(16)} ${a.ms}ms  ${String(a.note || '').slice(0, 72)}`);
  }
  if (extra.task) console.log(`\ntask: ${extra.task}`);
  if (extra.answerLength) console.log(`answer draft: ${extra.answerLength} chars`);
}

function parseArgs(argv) {
  const out = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith('--')) {
      const key = a.slice(2);
      const nxt = argv[i + 1];
      if (nxt && !nxt.startsWith('-')) {
        out[key] = nxt;
        i++;
      } else out[key] = true;
    } else out._.push(a);
  }
  return out;
}

function num(v, d) {
  const n = parseInt(v, 10);
  return Number.isFinite(n) ? n : d;
}

function delay(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

function sessionsPath(id) {
  return join(SESSIONS_DIR, `${id}.jsonl`);
}

function keepAlive() {
  process.on('SIGINT', () => {
    console.log('\nbye');
    process.exit(0);
  });
}

function die(msg) {
  console.error(`\n❌ ${msg}\n`);
  process.exit(1);
}

main().catch((e) => die(e.stack || e.message));