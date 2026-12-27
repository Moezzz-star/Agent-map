import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import type { Meta } from '../shared/types.ts';
import { HAS_SEARCH, providers, ROOT, SANDBOX } from './config.ts';
import { missions, usage } from './db.ts';
import * as engine from './engine.ts';
import { call } from './providers.ts';

const meta = (): Meta => ({
  providers: providers.map(p => {
    const u = usage(p.id);
    return { id: p.id, model: p.model, limit: p.limit, used: u.tokens, requests: u.requests, errors: u.errors };
  }),
  sandbox: SANDBOX,
  search: HAS_SEARCH,
});

async function compare(body: { ids?: string[]; prompt?: string }) {
  const prompt = String(body.prompt ?? '').trim();
  if (!prompt) throw new Error('Type a prompt first');
  return Promise.all((body.ids ?? []).slice(0, 3).map(async id => {
    const p = providers.find(x => x.id === id), start = Date.now();
    if (!p) return { id, text: 'Unknown model', tokens: 0, seconds: 0 };
    try {
      const r = await call(p, [{ role: 'user', content: prompt }], Math.min(1500, p.maxOutput));
      return { id, text: r.text, tokens: r.tokens, seconds: (Date.now() - start) / 1000 };
    } catch (e) { return { id, text: (e as Error).message, tokens: 0, seconds: 0 }; }
  }));
}

function route(url: string, b: any): unknown {
  if (url === '/api/missions') return { id: engine.createMission(b) };
  if (url === '/api/compare') return compare(b);
  const m = url.match(/^\/api\/missions\/(\d+)\/(\w+)$/);
  if (m) {
    const id = Number(m[1]);
    switch (m[2]) {
      case 'plan': engine.savePlan(id, b.agents, b.review); break;
      case 'start': engine.start(id); break;
      case 'stop': engine.stop(id); break;
      case 'resume': engine.resume(id); break;
      case 'delete': engine.remove(id); break;
      case 'apply': engine.applyChanges(id, b.acceptUnseen === true); break;
      case 'discard': engine.discardChanges(id); break;
      case 'revise': engine.revise(id, String(b.feedback ?? '')); break;
      default: throw new Error('Unknown action');
    }
    return {};
  }
  const a = url.match(/^\/api\/missions\/(\d+)\/agents\/([\w-]+)\/(\w+)$/);
  if (a) {
    const [, id, agent, verb] = a;
    if (verb === 'answer') engine.answer(Number(id), agent, b.approve === true, String(b.text ?? ''));
    else if (verb === 'retry') engine.retry(Number(id), agent);
    else if (verb === 'skip') engine.skip(Number(id), agent);
    else throw new Error('Unknown action');
    return {};
  }
  throw new Error('Unknown action');
}

/** Server-sent events: only missions that changed are sent again. */
function stream(req: http.IncomingMessage, res: http.ServerResponse) {
  res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' });
  const sent = new Map<number, number>();
  let lastMeta = '';
  const push = () => {
    const m = JSON.stringify(meta());
    if (m !== lastMeta) res.write(`event: meta\ndata: ${(lastMeta = m)}\n\n`);
    for (const [id, s] of missions) {
      if (sent.get(id) === s.version) continue;
      sent.set(id, s.version);
      res.write(`event: mission\ndata: ${JSON.stringify(s.mission)}\n\n`);
    }
    for (const id of sent.keys()) if (!missions.has(id)) { sent.delete(id); res.write(`event: removed\ndata: ${id}\n\n`); }
  };
  res.write('event: hello\ndata: {}\n\n');
  push();
  const timer = setInterval(push, 250);
  req.on('close', () => clearInterval(timer));
}

const TYPES: Record<string, string> = { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html; charset=utf-8', '.svg': 'image/svg+xml' };

export function createServer(port: number) {
  const dist = path.join(ROOT, 'dist');
  const hosts = [`localhost:${port}`, `127.0.0.1:${port}`];
  return http.createServer(async (req, res) => {
    const send = (code: number, body: string | Buffer, type = 'application/json') => {
      res.writeHead(code, {
        'content-type': type,
        'x-content-type-options': 'nosniff',
        'content-security-policy': "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; frame-ancestors 'none'",
      });
      res.end(body);
    };
    // Local use only: reject other hosts and other sites' requests.
    const origin = req.headers.origin;
    if (!hosts.includes(req.headers.host ?? '') || (origin && !hosts.some(h => origin === 'http://' + h))) return send(403, '{}');
    try {
      const url = new URL(req.url!, 'http://localhost').pathname;
      if (req.method === 'POST') {
        if (!req.headers['content-type']?.startsWith('application/json')) return send(415, '{}');
        const chunks: Buffer[] = [];
        let size = 0;
        for await (const c of req) {
          if ((size += c.length) > 100_000) throw new Error('Request too large');
          chunks.push(c);
        }
        return send(200, JSON.stringify(await route(url, JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}'))));
      }
      if (url === '/api/state') return send(200, JSON.stringify({ ...meta(), missions: [...missions.values()].map(s => s.mission) }));
      if (url === '/api/events') return stream(req, res);
      const diff = url.match(/^\/api\/missions\/(\d+)\/diff$/);
      if (diff) return send(200, JSON.stringify(engine.changesOf(Number(diff[1]))));
      let file = path.join(dist, url === '/' ? 'index.html' : url);
      if (!file.startsWith(dist + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) file = path.join(dist, 'index.html');
      if (!fs.existsSync(file)) return send(500, 'Run "npm run build" first.', 'text/plain');
      send(200, fs.readFileSync(file), TYPES[path.extname(file)] ?? 'application/octet-stream');
    } catch (e) {
      send(400, JSON.stringify({ error: (e as Error).message }));
    }
  });
}
