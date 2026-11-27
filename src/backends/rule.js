// RuleBackend — an offline stand-in for a Jeff-style decision model.
// Same shape as a real backend: `{state, question} -> {answerKey, probs, confidence, ms}`.
// It is deterministic and cheap (~1-6ms), so the whole workflow runs without a model.
// Swap it for LocalBackend or HttpBackend in backends/index.js (or via --backend).

const RNG = () => {
  // Deterministic pseudo-probabilities so a demo run is reproducible.
  let seed = 42;
  return () => {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff;
    return seed / 0x7fffffff;
  };
};
const rnd = RNG();

function spread(kind, answerKey, keys, high, rng) {
  // Build a plausible calibrated probability vector: answer gets `high`,
  // the rest share the remainder, deterministically jittered.
  const n = keys.length;
  const rest = (1 - high) / Math.max(1, n - 1);
  const probs = {};
  keys.forEach((k) => {
    probs[k] = k === answerKey ? high : Math.max(0.01, rest * (0.6 + 0.8 * rng()));
  });
  // renormalize
  const sum = Object.values(probs).reduce((a, b) => a + b, 0);
  for (const k of keys) probs[k] = probs[k] / sum;
  return probs;
}

function decide({ state, question }) {
  const { id, kind, keys, evaluate } = question;
  let answerKey;
  let high = 0.9;

  if (evaluate) {
    // Custom evaluator supplied by the loop (kept out of this file for clarity)
    answerKey = evaluate(state);
  } else if (id === 'loop.needsSearch') {
    answerKey = state.content && state.content.length > 200 ? 'no' : 'yes';
  } else if (id === 'loop.pickAction') {
    if (state.lastFailed) answerKey = 'go_back';
    else if (!state.content || state.content.length < 150) answerKey = 'search_web';
    else if ((state.links || []).length && state.content.length < 900) answerKey = 'follow_link';
    else if (state.content.length >= 700) answerKey = 'extract_content';
    else if (!state.extracted) answerKey = 'extract_content';
    else answerKey = 'done';
  } else if (id === 'loop.pickTarget') {
    answerKey = state.candidates && state.candidates.length ? state.candidates[0].key : null;
    if (!answerKey) answerKey = state.lastError ? 'retry' : 'abort';
  } else if (id === 'loop.gradeRisk') {
    answerKey = state.risk ?? 0;
  } else if (id === 'loop.stepOk') {
    answerKey = state.contentGrew || state.actionSucceeded ? true : false;
  } else if (id === 'loop.isDone') {
    answerKey =
      (state.content && state.content.length >= 700) || state.steps >= state.maxSteps ? true : false;
  } else if (id === 'loop.canDeliver') {
    answerKey = state.content && state.content.length >= 400 ? true : false;
  } else {
    answerKey = keys[0];
  }

  // noul answers are boolean; normalize to the option keys ('yes'/'no') so
  // probs, confidence and downstream consumers all line up
  const key = typeof answerKey === 'boolean' ? (answerKey ? 'yes' : 'no') : String(answerKey);
  const probs = spread(kind, key, keys, high, rnd);
  const confidence = probs[key];
  const ms = Math.round((0.8 + 3.2 * rnd()) * 10) / 10;

  return { answerKey: key, probs, confidence, ms };
}

export function createRuleBackend() {
  return { name: 'rule-judge', decide };
}