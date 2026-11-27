// Zero-dependency live server: serves the dashboard, streams events over SSE,
// and replays the journal to clients that connect mid-session.

import { createServer as httpServer } from 'node:http';
import { readFileSync, existsSync, readdirSync } from 'node:fs';
import { join, dirname, extname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { EventEmitter } from 'node:events';
import { Stats, SESSIONS_DIR } from './journal.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const WEB = join(ROOT, 'web');

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
};

export function createLiveServer({ port = 7799, host = '127.0.0.1', journal } = {}) {
  const bus = new EventEmitter();
  const stats = new Stats();
  const clients = new Set();
  const heartbeats = new Map();

  bus.on('event', (evt) => {
    stats.push(evt);
    for (const res of clients) {
      res.write(`id: ${evt.ts}\nevent: e\ndata: ${JSON.stringify(evt)}\n\n`);
    }
  });

  const server = httpServer(async (req, res) => {
    const url = new URL(req.url, `http://${req.headers.host}`);

    if (url.pathname === '/events') {
      res.writeHead(200, {
        'content-type': 'text/event-stream',
        'cache-control': 'no-cache',
        connection: 'keep-alive',
      });
      res.write(`id: 0\nevent: hello\ndata: ${JSON.stringify({ stats: stats.get(), journal: journal ? journal.path : null })}\n\n`);
      if (journal && existsSync(journal.path)) {
        const lines = readFileSync(journal.path, 'utf8').split('\n').filter(Boolean);
        for (const line of lines) {
          res.write(`id: ${Date.now()}\nevent: e\ndata: ${line}\n\n`);
        }
      }
      clients.add(res);
      const hb = setInterval(() => res.write(': ping\n\n'), 15000);
      heartbeats.set(res, hb);
      req.on('close', () => {
        clients.delete(res);
        clearInterval(heartbeats.get(res));
        heartbeats.delete(res);
      });
      return;
    }

    if (url.pathname === '/sessions') {
      const ids = [];
      for (const f of safeList()) ids.push(f.replace(/\.jsonl$/, ''));
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify(ids));
      return;
    }

    if (url.pathname === '/stats') {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify(stats.get()));
      return;
    }

    let file = url.pathname === '/' ? '/dashboard.html' : url.pathname;
    const fp = join(WEB, file);
    if (existsSync(fp) && fp.startsWith(WEB)) {
      res.writeHead(200, { 'content-type': MIME[extname(fp)] || 'text/plain' });
      res.end(readFileSync(fp));
      return;
    }

    res.writeHead(404, { 'content-type': 'text/plain' });
    res.end('not found');
  });

  return {
    bus,
    stats,
    start() {
      return new Promise((resolve) => server.listen(port, host, () => resolve(server.address())));
    },
    stop() {
      for (const res of clients) res.end();
      server.close();
    },
    address: () => server.address(),
  };
}

function safeList() {
  try {
    return readdirSync(SESSIONS_DIR).filter((f) => f.endsWith('.jsonl'));
  } catch {
    return [];
  }
}