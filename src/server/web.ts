import dns from 'node:dns';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import { SEARXNG_URL, TAVILY_KEY } from './config.ts';

const blocked = new net.BlockList();
for (const [ip, bits] of [['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16],
  ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['224.0.0.0', 3]] as const) blocked.addSubnet(ip, bits);
for (const [ip, bits] of [['::', 96], ['::1', 128], ['64:ff9b::', 96], ['2002::', 16], ['fc00::', 7], ['fe80::', 10], ['ff00::', 8]] as const)
  blocked.addSubnet(ip, bits, 'ipv6');

export function isPrivate(address: string) {
  const family = net.isIP(address);
  return !family || blocked.check(address, family === 6 ? 'ipv6' : 'ipv4');
}

/** Refuses private addresses at connect time, so DNS cannot be switched after a check. */
const lookup: net.LookupFunction = (host, options, done) => {
  dns.lookup(host, { ...options, all: true }, (err, found) => {
    if (err) return done(err, '');
    const list = found as dns.LookupAddress[];
    if (list.some(a => isPrivate(a.address))) return done(new Error('Private network addresses are blocked'), '');
    if ((options as dns.LookupOptions).all) (done as (e: null, a: dns.LookupAddress[]) => void)(null, list);
    else done(null, list[0].address, list[0].family);
  });
};

function get(url: URL, signal: AbortSignal): Promise<{ status: number; location?: string; type: string; body: string }> {
  if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new Error('Only http and https addresses are allowed');
  const host = url.hostname.replace(/^\[|\]$/g, '');
  if (net.isIP(host) && isPrivate(host)) throw new Error('Private network addresses are blocked');
  return new Promise((resolve, reject) => {
    (url.protocol === 'https:' ? https : http).get(url, { lookup, signal, headers: { 'user-agent': 'AgentMap', accept: 'text/*,application/json' } }, res => {
      const chunks: Buffer[] = [];
      let size = 0;
      const done = () => resolve({ status: res.statusCode!, location: res.headers.location, type: res.headers['content-type'] || '', body: Buffer.concat(chunks).toString('utf8') });
      res.on('data', c => { chunks.push(c); if ((size += c.length) > 800_000) { done(); res.destroy(); } });
      res.on('end', done).on('error', reject);
    }).on('error', reject);
  });
}

/** Every step is linear: a hostile page must not be able to stall the server. */
export function toText(html: string) {
  const lower = html.toLowerCase();
  const opening = /<(script|style|noscript|svg)\b/g;
  let kept = '', from = 0;
  for (let m = opening.exec(lower); m; m = opening.exec(lower)) {
    kept += html.slice(from, m.index) + ' ';
    const end = lower.indexOf('</' + m[1], opening.lastIndex);
    from = end < 0 ? html.length : end;
    opening.lastIndex = from;
  }
  kept += html.slice(from);
  return kept
    .replace(/<\/(p|div|li|h\d|tr|section|article)>|<br\b/gi, '\n$&')
    .replace(/<[^<>]*>/g, ' ')
    .replace(/&nbsp;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&')
    .split('\n').map(line => line.replace(/\s+/g, ' ').trim()).filter(Boolean).join('\n');
}

export async function fetchPage(address: string, signal: AbortSignal): Promise<string> {
  const limit = AbortSignal.any([signal, AbortSignal.timeout(20_000)]);
  let url = new URL(address);
  for (let hop = 0; hop < 5; hop++) {
    const res = await get(url, limit);
    if (res.status >= 300 && res.status < 400 && res.location) { url = new URL(res.location, url); continue; }
    if (res.status >= 400) throw new Error(`The page returned ${res.status}`);
    if (res.type && !/text|json|xml/.test(res.type)) throw new Error('Not a text page: ' + res.type);
    return res.type.includes('html') ? toText(res.body) : res.body;
  }
  throw new Error('Too many redirects');
}

export async function search(query: string, signal: AbortSignal): Promise<string> {
  const limit = AbortSignal.any([signal, AbortSignal.timeout(20_000)]);
  const res = TAVILY_KEY
    ? await fetch('https://api.tavily.com/search', { method: 'POST', signal: limit, headers: { 'content-type': 'application/json', authorization: 'Bearer ' + TAVILY_KEY }, body: JSON.stringify({ query, max_results: 5 }) })
    : await fetch(`${SEARXNG_URL.replace(/\/$/, '')}/search?format=json&q=${encodeURIComponent(query)}`, { signal: limit });
  if (!res.ok) throw new Error('Search failed with ' + res.status);
  const { results = [] } = (await res.json()) as { results?: { title: string; url: string; content?: string }[] };
  return results.slice(0, 5).map(r => `${r.title}\n${r.url}\n${(r.content || '').slice(0, 400)}`).join('\n\n') || 'No results.';
}
