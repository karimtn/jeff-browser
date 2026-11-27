// HttpBackend — talks to a Jeff/Jev-style System-1 endpoint over HTTP.
//
// The canonical server is `firelex/jeff` (`uv run jeff-serve`), which exposes:
//   POST /v1/systemone
//   { model, state: {...}, questions: { <id>: { type, instructions, criteria } } }
// and answers with per-option probabilities, a chosen option and confidence —
// the same wire protocol Jev uses (TypeSafe). Point JEFF_BASE_URL at it.
//
//   JEFF_BASE_URL=http://127.0.0.1:8765 node src/cli.js run --backend http ...

export function createHttpBackend({ baseUrl = process.env.JEFF_BASE_URL || 'http://127.0.0.1:8765' } = {}) {
  if (!baseUrl) throw new Error('HttpBackend needs a base URL (JEFF_BASE_URL or --base-url)');

  const kinds = { choice: 'choice', noul: 'noul', score: 'score' };

  return {
    name: `jeff@${baseUrl}`,
    async decide({ state, question }) {
      const started = Date.now();
      const q = {
        type: kinds[question.kind] || 'choice',
        instructions: question.ask,
        criteria: Object.fromEntries(
          (question.keys || []).map((k, i) => [String(i + 1), question.labels?.[k] || k])
        ),
      };
      const req = {
        model: process.env.JEFF_MODEL || 'jeff-latest',
        state: payloadState(state),
        questions: { [question.id]: q },
      };

      let res;
      try {
        res = await fetch(`${baseUrl}/v1/systemone`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(req),
        });
      } catch (e) {
        throw new Error(`Jeff server unreachable at ${baseUrl} (${e.message})`);
      }
      if (!res.ok) {
        throw new Error(`Jeff server error ${res.status}: ${(await res.text()).slice(0, 300)}`);
      }
      const body = await res.json();
      const ms = Date.now() - started;

      // Adapt {questionId: {probabilities, chosen, confidence}} into our shape.
      const raw = body[question.id] || body.answers?.[question.id] || body;
      const keys = question.keys || [];
      const probs = {};
      for (let i = 0; i < keys.length; i++) {
        const key = keys[i];
        const labelKey = String(i + 1);
        const p =
          raw.probabilities?.[key] ??
          raw.probabilities?.[labelKey] ??
          raw.probs?.[key] ??
          raw[labelKey];
        if (typeof p === 'number') probs[key] = p;
      }
      const answerKey = raw.chosen ?? raw.answer ?? (keys.length ? keys[0] : null);
      const confidence =
        raw.confidence ?? (answerKey != null ? probs[answerKey] ?? null : null);

      return { answerKey, probs, confidence, ms };
    },
  };
}

function payloadState(state) {
  const { candidates, labels, content, ...rest } = state;
  return {
    ...rest,
    content: content ? content.slice(0, 2000) : '',
    // shortlist: keep the top candidates only (~26 cap for Jeff-Gemma4-E2B)
    candidates: candidates ? candidates.slice(0, 26).map((c) => c.key) : [],
  };
}