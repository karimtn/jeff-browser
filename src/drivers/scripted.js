// ScriptedDriver — an offline "browse the web" simulator with a tiny site graph.
// Same interface as PlaywrightDriver, no browser needed, so the whole workflow
// (loop, decisions, journal, SSE dashboard) runs anywhere in seconds.
//
// The demo domain is deliberately boring so it stays deterministic:
//   search.example      → a search-results page (short content, links appear)
//   md.decision-models  → two small docs, each ~400-600 chars of content

const SITES = {
  'https://search.example/': {
    title: 'search.example — results',
    content: 'Agent decision-model search. Showing 3 results for "open source decision models for agents".',
  },
  'https://md.decision-models/jevloop': {
    title: 'JevLoop — a decision-centric runtime for agents',
    content:
      'Every fork in an agent loop is a full LLM call. JevLoop routes each branch — should I act, which tool, ' +
      'did it work, am I done, can I ship — to a fast decision model and keeps the LLM for writing only. ' +
      'The loop, backend seams, accounting and a web UI ship in one command, zero dependencies. ' +
      'Decisions run in a few milliseconds against a locally-served model; the model emits one generation per task.',
    related: ['https://md.decision-models/jeff'],
  },
  'https://md.decision-models/jeff': {
    title: 'Jeff — 0.8B decision models (29ms per decision)',
    content:
      'Jeff is a family of small models fine-tuned from Qwen3.5 and Gemma 4 for zero-shot classification. ' +
      'Describe a situation and list options in plain words; Jeff returns a calibrated probability per option ' +
      'from a single forward pass — no tokens generated, about 22-29ms per decision on an RTX PRO 6000. ' +
      'The Qwen 0.8B handles lists up to 254 options and runs on Apple MLX; the Gemma variant tops out at 26.',
    related: ['https://md.decision-models/jevloop'],
  },
};

const RESULTS_LINKS = [
  { key: 'tevloop', label: 'JevLoop — decision-centric runtime (repo, ~520 chars)', href: 'https://md.decision-models/jevloop' },
  { key: 'jeff', label: 'Jeff — 0.8B decision models, 29ms (model card, ~470 chars)', href: 'https://md.decision-models/jeff' },
  { key: 'search-more', label: 'search.example — more results for "system-1 agents"', href: 'https://search.example/?q=system-1+agents' },
];

export function createScriptedDriver() {
  const visited = new Set();

  return {
    name: 'scripted',

    start(task) {
      visited.clear();
      visited.add('https://search.example/');
      return {
        url: 'https://search.example/',
        title: SITES['https://search.example/'].title,
        content: SITES['https://search.example/'].content,
        links: [],
        query: '',
      };
    },

    candidates(state, action) {
      if (action === 'search_web') {
        // candidate query phrasings — one forward pass picks the best.
        // the key IS the query string, so the action log reads naturally.
        return [
          { key: state.task + ' — local decision models', label: `Search: "${state.task} — local decision models"` },
          { key: state.task + ' — 30ms benchmark', label: `Search: "${state.task} — 30ms benchmark"` },
          { key: state.task + ' — vs LLM calls', label: `Search: "${state.task} — comparison vs LLM calls"` },
        ];
      }
      if (action === 'follow_link') {
        // shortlist built by the driver; Jeff picks among these only
        const links = state.links || [];
        return links.map((l) => ({ key: l.href || l.key, label: l.label }));
      }
      return [];
    },

    act(state, action, target) {
      const t0 = Date.now();
      switch (action) {
        case 'search_web': {
          const query = target || state.task;
          const next = {
            ...state,
            url: `https://search.example/?q=${encodeURIComponent(query)}`,
            title: SITES['https://search.example/'].title,
            content:
              SITES['https://search.example/'].content +
              ` Query: "${query}" → 3 results (JevLoop, Jeff, more). Snippets: "open loop control in ms", "29ms forward pass", "zero dependencies".`,
            links: RESULTS_LINKS,
            query,
          };
          return {
            state: next,
            ok: true,
            ms: Math.round(Date.now() - t0),
            note: `Search executed: "${query}"`,
            url: next.url,
            title: next.title,
          };
        }
        case 'follow_link': {
          const [href] = String(target).split('|');
          const page = SITES[href];
          if (!page || visited.has(href)) {
            return { state, ok: false, ms: 1, note: `Link unavailable (${href})` };
          }
          visited.add(href);
          const related = (page.related || [])
            .filter((h) => !visited.has(h))
            .map((h) => ({ key: h, label: `Relates: ${SITES[h].title}` }));
          const next = {
            ...state,
            url: href,
            title: page.title,
            content: `${state.content}\n\n## ${page.title}\n${page.content}`,
            links: related,
          };
          return {
            state: next,
            ok: true,
            ms: Math.round(80 + Date.now() - t0),
            note: `Opened: ${page.title}`,
            url: href,
            title: page.title,
          };
        }
        case 'extract_content': {
          return {
            state: { ...state, extracted: true },
            ok: true,
            ms: Math.round(200 + Date.now() - t0),
            note: `Extracted ${state.content.length} chars of page content`,
          };
        }
        case 'go_back': {
          return { state, ok: true, ms: 20, note: 'Went back (simulated)' };
        }
        default:
          return { state, ok: false, ms: 1, note: `Unknown action "${action}"` };
      }
    },

    async close() {},
  };
}