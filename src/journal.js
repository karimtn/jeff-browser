// Journal — JSONL event log + incremental stats. Zero dependencies.
// Every event the loop emits lands here, one JSON per line, and is also what
// the SSE server replays to a freshly-opened dashboard.

import { mkdirSync, appendFileSync, readFileSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const SESSIONS_DIR = join(dirname(fileURLToPath(import.meta.url)), '..', 'sessions');

export function newSessionId() {
  return 'sess-' + new Date().toISOString().replace(/[:.]/g, '-');
}

export function createJournal(id) {
  mkdirSync(SESSIONS_DIR, { recursive: true });
  const path = join(SESSIONS_DIR, `${id}.jsonl`);
  return {
    path,
    append(evt) {
      appendFileSync(path, JSON.stringify(evt) + '\n');
    },
  };
}

export function readJournal(id) {
  const path = join(SESSIONS_DIR, `${id}.jsonl`);
  if (!existsSync(path)) return [];
  return readFileSync(path, 'utf8')
    .split('\n')
    .filter(Boolean)
    .map((l) => JSON.parse(l));
}

export function listSessions() {
  if (!existsSync(SESSIONS_DIR)) return [];
  return readdirSync(SESSIONS_DIR)
    .filter((f) => f.endsWith('.jsonl'))
    .map((f) => ({
      id: f.replace(/\.jsonl$/, ''),
      events: countLines(join(SESSIONS_DIR, f)),
    }));
}

import { readdirSync } from 'node:fs';
function countLines(p) {
  try {
    return readFileSync(p, 'utf8').split('\n').filter(Boolean).length;
  } catch {
    return 0;
  }
}

// ---------------------------------------------------------------- stats ----

export class Stats {
  constructor() {
    this.reset();
  }
  reset() {
    this.startedAt = Date.now();
    this.decisions = 0;
    this.byKind = { choice: 0, noul: 0, score: 0 };
    this.byId = {};
    this.latencies = [];
    this.decisionMs = 0;
    this.actions = []; // {action, ms, ok, url, title, note, ts}
    this.modelCalls = 0;
    this.modelMs = 0;
    this.estTokensOut = 0;
    this.steps = 0;
    this.currentUrl = '';
    this.currentTitle = '';
    this.askHuman = 0;
    this.backend = '';
    this.driver = '';
    this.task = '';
  }
  push(evt) {
    switch (evt.type) {
      case 'run:start':
        this.backend = evt.backend;
        this.driver = evt.driver;
        this.task = evt.task;
        break;
      case 'decision':
        this.decisions++;
        this.byKind[evt.kind] = (this.byKind[evt.kind] || 0) + 1;
        this.byId[evt.id] = (this.byId[evt.id] || 0) + 1;
        this.latencies.push(evt.ms);
        this.decisionMs += evt.ms;
        break;
      case 'action':
        this.actions.push(evt);
        this.currentUrl = evt.url || this.currentUrl;
        this.currentTitle = evt.title || this.currentTitle;
        break;
      case 'model':
        this.modelCalls++;
        this.modelMs += evt.ms;
        this.estTokensOut += evt.outTokens || 0;
        break;
      case 'ask_human':
        this.askHuman++;
        break;
      case 'step':
        this.steps = evt.step;
        break;
    }
  }
  get() {
    const l = this.latencies.sort((a, b) => a - b);
    const avg = this.latencies.length
      ? Math.round((this.latencies.reduce((a, b) => a + b, 0) / this.latencies.length) * 10) / 10
      : 0;
    const pct = (q) => (l.length ? l[Math.floor(q * (l.length - 1))] : 0);
    const wall = Date.now() - this.startedAt;
    return {
      decisions: this.decisions,
      byKind: this.byKind,
      byId: this.byId,
      latency: { avg, p50: pct(0.5), p95: pct(0.95), max: l[l.length - 1] || 0, decisionMs: Math.round(this.decisionMs) },
      actions: this.actions,
      actCount: this.actions.filter((a) => a.ok).length,
      modelCalls: this.modelCalls,
      modelMs: this.modelMs,
      estTokensOut: this.estTokensOut,
      ratio: this.modelCalls ? Math.round(this.decisions / this.modelCalls) : this.decisions,
      steps: this.steps,
      wallMs: wall,
      currentUrl: this.currentUrl,
      currentTitle: this.currentTitle,
      askHuman: this.askHuman,
      backend: this.backend,
      driver: this.driver,
      task: this.task,
    };
  }
}