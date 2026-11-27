// LocalBackend — runs a Jeff checkpoint in-process via a tiny Python helper.
//
// The homegrown path (matches RayCodes_JeffGemma/main.py):
//   - pip install transformers torch
//   - hf download mstrasser/Jeff-Gemma4-E2B --local-dir models/Jeff-Gemma4-E2B
//     (or mstrasser/Jeff-Qwen3.5-0.8B — recommended: 22ms, up to 254 options, runs on MLX)
//   - node src/cli.js run --backend local
//
// Node can't import torch, so we shell out to a one-shot Python process per
// question (or a persistent one, see local.py). If you already run the
// jeff-serve HTTP server, prefer HttpBackend — it keeps the model warm.

import { spawn } from 'node:child_process';

export function createLocalBackend() {
  const modelPath = process.env.JEFF_LOCAL_PATH || 'models/Jeff-Gemma4-E2B';
  const script = process.env.JEFF_LOCAL_SCRIPT || new URL('./local.py', import.meta.url).pathname;

  function runOnce(input) {
    return new Promise((resolve, reject) => {
      const child = spawn('python3', [script], { stdio: ['pipe', 'pipe', 'inherit'] });
      let out = '';
      const onData = (c) => (out += c);
      child.stdout.on('data', onData);
      child.once('error', reject);
      child.once('exit', (code) => {
        child.stdout.off('data', onData);
        if (code !== 0) return reject(new Error(`local.py exited ${code}: ${out.slice(-300)}`));
        try {
          resolve(JSON.parse(out.trim()));
        } catch (e) {
          reject(new Error(`local.py output not parseable: ${e.message}`));
        }
      });
      child.stdin.end(JSON.stringify(input));
    });
  }

  return {
    name: `jeff-local:${modelPath}`,
    async decide({ state, question }) {
      const started = Date.now();
      const labels = Object.fromEntries(
        (question.keys || []).map((k) => [k, question.labels?.[k] || k])
      );
      const input = {
        model_path: modelPath,
        state: {
          task: state.task,
          url: state.url || '',
          title: state.title || '',
          content: (state.content || '').slice(0, 1500),
        },
        labels,
      };
      const parsed = await runOnce(input);
      const scores = parsed.scores || parsed;
      const probs = {};
      const keys = question.keys || [];
      keys.forEach((k) => {
        const p = scores[k];
        if (typeof p === 'number') probs[k] = p;
      });
      let answerKey = keys[0];
      for (const k of keys) if ((probs[k] ?? 0) > (probs[answerKey] ?? 0)) answerKey = k;
      return {
        answerKey,
        probs,
        confidence: probs[answerKey] ?? null,
        ms: parsed.ms ?? Date.now() - started,
      };
    },
  };
}