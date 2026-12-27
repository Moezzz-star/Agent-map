import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { Mission } from '../shared/types.ts';
import { DATA_DIR } from './config.ts';

/** A chat message in the OpenAI format. */
export interface Message {
  role: 'system' | 'user' | 'assistant' | 'tool';
  content: string | null;
  tool_calls?: ToolCall[];
  tool_call_id?: string;
}
export interface ToolCall {
  id: string;
  type: 'function';
  function: { name: string; arguments: string };
  extra_content?: unknown;
}
export interface Stored {
  mission: Mission;
  /** Model conversations per agent. Never sent to the browser. */
  chats: Record<string, Message[]>;
  version: number;
}
export interface Usage { tokens: number; requests: number; errors: number }

fs.mkdirSync(DATA_DIR, { recursive: true });
const sql = new DatabaseSync(path.join(DATA_DIR, 'agentmap.db'));
sql.exec(`PRAGMA journal_mode=WAL;
CREATE TABLE IF NOT EXISTS missions(id INTEGER PRIMARY KEY, data TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS usage(day TEXT, provider TEXT, data TEXT, PRIMARY KEY(day,provider));
CREATE TABLE IF NOT EXISTS meta(key TEXT PRIMARY KEY, value INTEGER);`);

export const missions = new Map<number, Stored>();
for (const row of sql.prepare('SELECT data FROM missions ORDER BY id').all()) {
  const s = JSON.parse(row.data as string) as Stored;
  missions.set(s.mission.id, s);
}

const dirty = new Set<number>();
let timer: NodeJS.Timeout | undefined;

/** Mark a mission changed. Only changed missions are written and re-sent. */
export function touch(s: Stored) {
  s.version++;
  dirty.add(s.mission.id);
  timer ??= setTimeout(flush, 200);
}
export function flush() {
  clearTimeout(timer);
  timer = undefined;
  const put = sql.prepare('INSERT OR REPLACE INTO missions VALUES(?,?)');
  for (const id of dirty) {
    const s = missions.get(id);
    if (s) put.run(id, JSON.stringify(s, (k, v) => (k === 'live' ? undefined : v)));
  }
  dirty.clear();
}
export function nextId() {
  const id = Number(sql.prepare("SELECT value FROM meta WHERE key='next'").get()?.value ?? 1);
  sql.prepare("INSERT OR REPLACE INTO meta VALUES('next',?)").run(id + 1);
  return id;
}
export function drop(id: number) {
  missions.delete(id);
  dirty.delete(id);
  sql.prepare('DELETE FROM missions WHERE id=?').run(id);
}

const today = () => new Date().toISOString().slice(0, 10);
export function usage(provider: string): Usage {
  const row = sql.prepare('SELECT data FROM usage WHERE day=? AND provider=?').get(today(), provider);
  return row ? JSON.parse(row.data as string) : { tokens: 0, requests: 0, errors: 0 };
}
export function count(provider: string, tokens: number, ok: boolean) {
  const u = usage(provider);
  u.tokens += tokens;
  u.requests++;
  if (!ok) u.errors++;
  sql.prepare('INSERT OR REPLACE INTO usage VALUES(?,?,?)').run(today(), provider, JSON.stringify(u));
}
