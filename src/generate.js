// Generation seam — the ONE expensive call in the loop. Jeff decides; this writes.
// Default: MockGenerator (offline, ~400ms, estimates tokens).
// Real: OpenAI-compatible endpoint (OpenAI, Ollama on :11434, ...) via
//       GENERATOR_BASE_URL / GENERATOR_API_KEY / GENERATOR_MODEL.

export function createGenerator() {
  const baseUrl = process.env.GENERATOR_BASE_URL;
  if (baseUrl) return createHttpGenerator({ baseUrl });
  return createMockGenerator();
}

export function createMockGenerator() {
  return {
    name: 'mock',
    async generate({ task, state }) {
      const ms = 320 + Math.floor(Math.random() * 180);
      const answer = buildAnswer(task, state);
      const outTokens = Math.round(answer.length / 4);
      return { text: answer, ms, outTokens, model: 'mock-writer' };
    },
  };
}

function buildAnswer(task, state) {
  const visited = (state.content || '').split('\n\n').filter((b) => b.startsWith('## ')).length;
  return [
    `Based on ${visited} page(s) browsed while deciding, here is the answer to: "${task}".`,
    '',
    state.currentFinding ? state.currentFinding : (state.content || '').slice(0, 600),
    '',
    `(Answer drafted by the ${state.extracted ? 'extractor + writer' : 'writer'} — Jeff handled ${8} loop decisions.)`,
  ].join('\n');
}

export function createHttpGenerator({ baseUrl, apiKey = process.env.GENERATOR_API_KEY, model = process.env.GENERATOR_MODEL || 'gpt-4o-mini' }) {
  return {
    name: `llm@${baseUrl}`,
    async generate({ task, state }) {
      const t0 = Date.now();
      const res = await fetch(`${baseUrl.replace(/\/$/, '')}/chat/completions`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          ...(apiKey ? { authorization: `Bearer ${apiKey}` } : {}),
        },
        body: JSON.stringify({
          model,
          messages: [
            { role: 'system', content: 'You write final answers for an agent that just browsed and decided with a fast decision model. Answer the task using only the browsed content.' },
            { role: 'user', content: `Task: ${task}\n\nBrowsed content:\n${(state.content || '').slice(0, 4000)}` },
          ],
          max_tokens: 400,
        }),
      });
      if (!res.ok) throw new Error(`generator ${res.status}: ${(await res.text()).slice(0, 200)}`);
      const body = await res.json();
      const text = body.choices?.[0]?.message?.content ?? '';
      return {
        text,
        ms: Date.now() - t0,
        outTokens: body.usage?.completion_tokens ?? Math.round(text.length / 4),
        model,
      };
    },
  };
}