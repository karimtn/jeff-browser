// PlaywrightDriver — real web browsing. Same interface as ScriptedDriver.
// Requires: `npm i playwright && npx playwright install chromium`.
// The agent loop calls this via --driver playwright. Every navigation is a real
// browser session; decisions still come from the Jeff backend.

let chromium = null;

export function createPlaywrightDriver({ headless = true, searchUrl } = {}) {
  let browser = null;
  let page = null;

  async function ensure() {
    if (browser) return;
    try {
      ({ chromium } = await import('playwright'));
    } catch {
      throw new Error(
        'Playwright is not installed. Run:  npm i playwright  &&  npx playwright install chromium'
      );
    }
    browser = await chromium.launch({ headless });
    page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  }

  async function grab() {
    const data = await page.evaluate(() => {
      const title = document.title;
      const main = document.querySelector('main, article, #content, body');
      const text = (main ? main.innerText : '').replace(/\s+/g, ' ').slice(0, 2000);
      const links = Array.from(document.querySelectorAll('a[href]'))
        .map((a) => ({ href: a.href, text: (a.innerText || '').trim().slice(0, 90) }))
        .filter((l) => l.href.startsWith('http') && l.text)
        .slice(0, 8);
      return { title, content: text, links };
    });
    return {
      url: page.url(),
      title: data.title,
      content: data.content,
      links: data.links.map((l, i) => ({ key: `link${i}`, label: `"${l.text}" → ${l.href}`, href: l.href })),
    };
  }

  return {
    name: 'playwright',

    async start(task) {
      await ensure();
      const q = searchUrl || 'https://html.duckduckgo.com/html/?q=';
      await page.goto(q + encodeURIComponent(task), { waitUntil: 'domcontentloaded' });
      await page.waitForTimeout(600);
      return grab();
    },

    async candidates(state, action) {
      if (action === 'search_web') {
        return [
          { key: 'q1', label: `Search: "${state.task} — local decision models"` },
          { key: 'q2', label: `Search: "${state.task} — benchmarks latency"` },
          { key: 'q3', label: `Search: "${state.task} — agent loop integration"` },
        ];
      }
      if (action === 'follow_link') {
        await ensure();
        return (state.links || []).map((l, i) => ({
          key: `${i}|${l.href}`,
          label: l.label.slice(0, 120),
        }));
      }
      return [];
    },

    async act(state, action, target) {
      await ensure();
      const t0 = Date.now();
      try {
        if (action === 'search_web') {
          const q = searchUrl || 'https://html.duckduckgo.com/html/?q=';
          await page.goto(q + encodeURIComponent(target || state.task), { waitUntil: 'domcontentloaded' });
          await page.waitForTimeout(500);
          const g = await grab();
          return { state: g, ok: true, ms: Date.now() - t0, note: `Search: "${target}"`, url: g.url, title: g.title };
        }
        if (action === 'follow_link') {
          const idx = Number(target.split('|')[0]);
          const link = (state.links || [])[idx];
          if (!link) return { state, ok: false, ms: 1, note: 'Link went away while deciding' };
          await page.goto(link.href, { waitUntil: 'domcontentloaded' });
          await page.waitForTimeout(700);
          const g = await grab();
          g.links = (g.links || []).slice(0, 6);
          return { state: g, ok: true, ms: Date.now() - t0, note: `Opened: ${g.title}`, url: g.url, title: g.title };
        }
        if (action === 'extract_content') {
          return { state, ok: true, ms: 300, note: `Extracted ${(state.content || '').length} chars` };
        }
        if (action === 'go_back') {
          await page.goBack({ waitUntil: 'domcontentloaded' }).catch(() => {});
          const g = await grab();
          return { state: g, ok: true, ms: Date.now() - t0, note: 'Went back' };
        }
        return { state, ok: false, ms: 1, note: `Unhandled "${action}"` };
      } catch (e) {
        return { state, ok: false, ms: Date.now() - t0, note: `Browser error: ${e.message.slice(0, 120)}` };
      }
    },

    async close() {
      if (browser) await browser.close();
    },
  };
}