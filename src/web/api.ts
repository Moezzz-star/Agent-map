import { useEffect, useState } from 'react';
import type { Meta, Mission } from '../shared/types.ts';

export async function post<T = unknown>(url: string, body: unknown = {}): Promise<T | undefined> {
  try {
    const res = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    const json = await res.json();
    if (!res.ok) throw new Error(json.error || 'Request failed');
    return json as T;
  } catch (e) {
    alert((e as Error).message);
    return undefined;
  }
}

export function useServer() {
  const [meta, setMeta] = useState<Meta>({ providers: [], sandbox: 'off', search: false });
  const [missions, setMissions] = useState<Record<number, Mission>>({});
  const [online, setOnline] = useState(true);
  useEffect(() => {
    const events = new EventSource('/api/events');
    // A new connection resends everything, so start clean.
    events.addEventListener('hello', () => { setOnline(true); setMissions({}); });
    events.addEventListener('meta', e => setMeta(JSON.parse(e.data)));
    events.addEventListener('mission', e => {
      const m: Mission = JSON.parse(e.data);
      setMissions(all => ({ ...all, [m.id]: m }));
    });
    events.addEventListener('removed', e => setMissions(all => {
      const next = { ...all };
      delete next[Number(e.data)];
      return next;
    }));
    events.onerror = () => setOnline(false);
    return () => events.close();
  }, []);
  return { meta, missions: Object.values(missions).sort((a, b) => b.id - a.id), online };
}

export const tokens = (n: number) => (n >= 10_000 ? Math.round(n / 1000) + 'k' : n.toLocaleString('en-US'));
