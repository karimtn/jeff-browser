// The browsing loop. One expensive call (generator); everything else is a Jeff
// decision: do-I-need-to-browse, which action, which target, how risky, did it
// work, am I done, can I ship. Every decision + action + model call becomes an
// event on the bus -> JSONL journal + SSE dashboard, in real time.

import { createRuleBackend } from './backends/rule.js';

const ACTIONS = {
  search_web: 'Run a web search (one forward pass picks the query)',
  follow_link: 'Open one of the links on the current page',
  extract_content: 'Extract the current page body into the digest',
  go_back: 'Undo the last navigation',
  done: 'Enough material gathered — stop browsing',
};

export async function runSession({ task, driver, backend, generator, bus, journal, maxSteps = 12, approveRisk = false }) {
  const t0 = Date.now();
  const sessionId = journal?.id || 'live';

  const push = (evt) => {
    evt.ts = Date.now();
    if (journal) journal.append(evt);
    if (bus) bus.emit('event', evt);
  };

  push({ type: 'run:start', sessionId, task, backend: backend.name, driver: driver.name });

  let started;
  try {
    started = await driver.start(task);
  } catch (e) {
    push({ type: 'error', message: e.message });
    throw e;
  }

  let state = {
    task,
    url: started.url,
    title: started.title,
    content: started.content || '',
    links: started.links || [],
    steps: 0,
    maxSteps,
    lastFailed: false,
    extracted: false,
    risk: 0,
  };

  async function ask(id, kind, { ask, keys, labels, evaluate }) {
    const question = { id, kind, ask, keys, labels, evaluate };
    const t = Date.now();
    let res;
    try {
      res = await backend.decide({ state, question });
    } catch (e) {
      push({ type: 'warn', id, message: `${backend.name} unavailable (${e.message}) — falling back to rule judge` });
      res = createRuleBackend().decide({ state, question });
    }
    const probs = res.probs || {};
    push({
      type: 'decision',
      id,
      kind,
      ask,
      step: state.steps,
      answer: String(res.answerKey),
      prob: res.confidence ?? probs[res.answerKey] ?? 0,
      options: (keys || []).map((k) => ({
        key: String(k),
        label: (labels && labels[k]) || k,
        p: Math.round((probs[k] ?? 0) * 1000) / 1000,
      })),
      ms: res.ms ?? Date.now() - t,
      backend: backend.name,
    });
    return res;
  }
  const yes = (r) => String(r.answerKey) === 'yes' || r.answerKey === true;
  const no = (r) => !yes(r);

  async function act(actionKey, target) {
    const t = Date.now();
    const out = await driver.act(state, actionKey, target);
    const grew = out.state.content && out.state.content.length > (state.content || '').length + 40;
    state = {
      ...out.state,
      task,
      steps: state.steps,
      maxSteps,
      lastFailed: !out.ok,
      contentGrew: grew,
      actionSucceeded: out.ok,
      extracted: out.state.extracted || state.extracted,
    };
    push({
      type: 'action',
      action: actionKey,
      ok: out.ok,
      note: out.note || '',
      url: out.url || state.url,
      title: out.title || state.title,
      contentLen: (out.state.content || '').length,
      grew,
      ms: out.ms,
      step: state.steps,
    });
    return { ok: out.ok, grew };
  }

  // ---- the loop ----
  let answer = null;
  for (; state.steps < maxSteps; ) {
    state.steps++;
    push({ type: 'step', step: state.steps, url: state.url });
    if (state.steps > 1) await sleep(120); // let the dashboard breathe

    // 1) Do we need to browse at all? (asked once, at the top of the loop)
    if (state.steps === 1) {
      const need = await ask('loop.needsSearch', 'noul', {
        ask: 'Does answering this task require searching / browsing the web?',
        keys: ['no', 'yes'],
        labels: { no: 'Answer directly, no browsing', yes: 'Search and browse' },
      });
      if (no(need)) {
        push({ type: 'skip', step: state.steps, reason: 'needsSearch=no — answering from knowledge' });
        break;
      }
    }

    // 2) Which action next? (candidates rebuilt every step)
    const allowed = Object.keys(ACTIONS).filter((a) => {
      if (a === 'follow_link' && !(state.links || []).length) return false;
      if (a === 'go_back' && state.steps <= 2) return false;
      return true;
    });
    const plan = await ask('loop.pickAction', 'choice', {
      ask: 'Which action should the agent take next?',
      keys: allowed,
      labels: ACTIONS,
    });
    const actionKey = String(plan.answerKey);
    if (actionKey === 'done') break;

    // 3) Pick the concrete target (query / link) with a second decision
    let target = null;
    const cands = await driver.candidates(state, actionKey);
    if (cands.length) {
      const picks = cands.slice(0, 26); // Jeff-Gemma4-E2B shortlist cap
      // attach with the SAME keys the decision question uses, so a picked
      // answerKey maps straight back to a candidate
      const framed = picks.map((c, i) => ({ ...c, key: `t${i}` }));
      state = { ...state, candidates: framed };
      const pick = await ask('loop.pickTarget', 'choice', {
        ask: `Which ${actionKey} target?`,
        keys: framed.map((c) => c.key),
        labels: Object.fromEntries(framed.map((c) => [c.key, c.label])),
      });
      const idx = Number(String(pick.answerKey).replace('t', ''));
      target = picks[idx] ? picks[idx].key : null; // original candidate key → driver
    }

    // 4) Risk gate before a side effect
    const risk = await ask('loop.gradeRisk', 'score', {
      ask: 'How risky is this action?',
      keys: ['0', '1', '2'],
      labels: { 0: 'safe — read-only navigation', 1: 'reversible — navigation/form', 2: 'irreversible or costly' },
    });
    if (String(risk.answerKey) === '2') {
      push({ type: 'ask_human', step: state.steps, action: actionKey, reason: 'gradeRisk=2 — requires human authorisation' });
      if (!approveRisk) {
        push({ type: 'action', action: 'blocked', ok: false, note: 'Blocked: gradeRisk=2, no human in the loop', ms: 0, step: state.steps });
        break;
      }
    }

    // 5) Do it
    const acted = await act(actionKey, target);

    // 6) Did it work?
    const okRes = await ask('loop.stepOk', 'noul', {
      ask: 'Did that action succeed and make progress?',
      keys: ['no', 'yes'],
    });
    if (no(okRes)) {
      await act('go_back', null);
      continue;
    }

    // 7) Are we done?
    const done = await ask('loop.isDone', 'noul', {
      ask: 'Is enough material gathered to answer the task?',
      keys: ['no', 'yes'],
    });
    if (yes(done)) break;
  }

  // ---- write (the only expensive call) ----
  const genRes = await generator.generate({ task, state });
  push({
    type: 'model',
    step: state.steps,
    model: genRes.model || genRes.name,
    ms: genRes.ms,
    outTokens: genRes.outTokens,
    note: 'final answer draft',
  });

  // ---- delivery gate: can we ship this? ----
  const deliver = await ask('loop.canDeliver', 'noul', {
    ask: 'Is the drafted answer good enough to ship?',
    keys: ['no', 'yes'],
  });
  if (no(deliver)) {
    const rev = await generator.generate({ task, state, revision: 1 });
    push({ type: 'model', step: state.steps, model: rev.model || 'mock', ms: rev.ms, outTokens: rev.outTokens, note: 'revision after canDeliver=no' });
    answer = rev.text;
  } else {
    answer = genRes.text;
  }

  push({ type: 'answer', text: answer.slice(0, 400) });
  push({ type: 'run:end', wallMs: Date.now() - t0, steps: state.steps, finalUrl: state.url });
  return { sessionId, answer, state };
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}