/**
 * Agents never touch your project directly. Each mission gets two copies:
 * "base" (as it was) and "work" (what agents change). You review the
 * difference, and only then is it applied.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { FileChange, Mission } from '../shared/types.ts';
import { DATA_DIR, OUTPUT_DIR } from './config.ts';

const SKIP_DIRS = new Set(['.git', 'node_modules', '.venv', 'venv', '__pycache__', 'target', '.next', '.cache', '.ssh', '.aws', '.gnupg']);
const SECRET = /^(\.env(\..*)?|\.npmrc|\.netrc|\.pypirc|id_(rsa|dsa|ecdsa|ed25519)(\.pub)?|.*\.(pem|key|p12|pfx)|credentials(\.json)?|secrets?\.(json|ya?ml|toml))$/i;
const MAX_FILE = 1_000_000, MAX_FILES = 3000, MAX_TOTAL = 40_000_000;

export const hidden = (rel: string) => {
  const parts = rel.split(/[\\/]/);
  const name = parts.at(-1)!;
  return parts.some(p => SKIP_DIRS.has(p.toLowerCase())) || (SECRET.test(name) && name !== '.env.example');
};

export const dirs = (id: number) => {
  const root = path.join(DATA_DIR, 'missions', String(id));
  return { root, base: path.join(root, 'base'), work: path.join(root, 'work') };
};

/** Regular files only: links are never followed. */
export function walk(root: string): string[] {
  const out: string[] = [];
  const visit = (rel: string) => {
    for (const entry of fs.readdirSync(path.join(root, rel), { withFileTypes: true })) {
      const next = rel ? `${rel}/${entry.name}` : entry.name;
      if (hidden(next)) continue;
      if (entry.isDirectory()) visit(next);
      else if (entry.isFile() && out.push(next) > MAX_FILES) throw new Error(`More than ${MAX_FILES} files. Nothing was compared or applied.`);
    }
  };
  if (fs.existsSync(root)) visit('');
  return out.sort();
}

export function checkProjectPath(input: string): string {
  if (!input.trim()) return '';
  const full = path.resolve(input.trim().replace(/^~(?=$|[\\/])/, os.homedir()));
  if (!fs.existsSync(full) || !fs.statSync(full).isDirectory()) throw new Error('That project folder does not exist');
  const real = fs.realpathSync(full);
  if (real === path.parse(real).root || real === fs.realpathSync(os.homedir())) throw new Error('Choose a project folder, not your whole home or disk');
  if (inside(DATA_DIR, real)) throw new Error('That folder holds AgentMap\'s own data');
  return real;
}
const inside = (parent: string, child: string) => child === parent || child.startsWith(parent + path.sep);

export function createWorkspace(m: Mission) {
  const { base, work } = dirs(m.id);
  fs.mkdirSync(base, { recursive: true });
  fs.mkdirSync(work, { recursive: true });
  if (!m.projectPath) return;
  let total = 0, files = 0;
  for (const rel of walk(m.projectPath)) {
    const from = path.join(m.projectPath, rel);
    // AgentMap's own data must not be copied into itself.
    if (inside(DATA_DIR, from) || inside(OUTPUT_DIR, from)) continue;
    const size = fs.statSync(from).size;
    if (size > MAX_FILE) continue;
    if (++files > MAX_FILES || (total += size) > MAX_TOTAL) throw new Error('The project is too large. Choose a smaller folder.');
    for (const dest of [base, work]) {
      fs.mkdirSync(path.dirname(path.join(dest, rel)), { recursive: true });
      fs.copyFileSync(from, path.join(dest, rel));
    }
  }
}
/** Throw away what agents changed. */
export function reset(id: number) {
  const { base, work } = dirs(id);
  fs.rmSync(work, { recursive: true, force: true });
  fs.cpSync(base, work, { recursive: true });
}
export const removeWorkspace = (id: number) => fs.rmSync(dirs(id).root, { recursive: true, force: true });

/** Resolve a path an agent gave. Throws if it could leave the workspace. */
export function resolveIn(root: string, rel: string): string {
  const full = path.resolve(root, rel || '.');
  if (!inside(root, full)) throw new Error('Path is outside the project: ' + rel);
  const relative = path.relative(root, full);
  // Windows ignores trailing dots and spaces, which would get around the check below.
  if (relative && (hidden(relative) || relative.split(path.sep).some(s => /[. ]$|:/.test(s)))) throw new Error('That file is off limits: ' + rel);
  for (let d = full; d !== root; d = path.dirname(d)) {
    const stat = fs.lstatSync(d, { throwIfNoEntry: false });
    if (stat?.isSymbolicLink()) throw new Error('Links are not allowed: ' + rel);
    if (stat && !stat.isFile() && !stat.isDirectory()) throw new Error('Not a regular file: ' + rel);
  }
  return full;
}

/** Throws on anything that is not UTF-8, which editing as text would damage. */
export const decode = (bytes: Buffer) => new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
const isText = (bytes: Buffer) => { try { decode(bytes); return !bytes.includes(0); } catch { return false; } };

/** Line diff with three lines of context. */
export function diffLines(a: string, b: string): string[] {
  const x = a ? a.replace(/\n$/, '').split('\n') : [], y = b ? b.replace(/\n$/, '').split('\n') : [];
  let start = 0;
  while (start < x.length && start < y.length && x[start] === y[start]) start++;
  let end = 0;
  while (end < x.length - start && end < y.length - start && x[x.length - 1 - end] === y[y.length - 1 - end]) end++;
  const p = x.slice(start, x.length - end), q = y.slice(start, y.length - end);
  const ops: string[] = x.slice(0, start).map(l => ' ' + l);
  if (p.length * q.length > 4_000_000) ops.push(...p.map(l => '-' + l), ...q.map(l => '+' + l));
  else {
    // Longest common subsequence of the differing middle.
    const t = Array.from({ length: p.length + 1 }, () => new Uint32Array(q.length + 1));
    for (let i = p.length - 1; i >= 0; i--)
      for (let j = q.length - 1; j >= 0; j--)
        t[i][j] = p[i] === q[j] ? t[i + 1][j + 1] + 1 : Math.max(t[i + 1][j], t[i][j + 1]);
    let i = 0, j = 0;
    while (i < p.length || j < q.length) {
      if (i < p.length && j < q.length && p[i] === q[j]) { ops.push(' ' + p[i]); i++; j++; }
      else if (i < p.length && (j === q.length || t[i + 1][j] >= t[i][j + 1])) ops.push('-' + p[i++]);
      else ops.push('+' + q[j++]);
    }
  }
  ops.push(...x.slice(x.length - end).map(l => ' ' + l));
  const keep = new Uint8Array(ops.length);
  ops.forEach((op, i) => { if (op[0] !== ' ') keep.fill(1, Math.max(0, i - 3), i + 4); });
  const out: string[] = [];
  let line = 1;
  ops.forEach((op, i) => {
    if (keep[i]) { if (!keep[i - 1]) out.push(`@ line ${line}`); out.push(op); }
    if (op[0] !== '+') line++;
  });
  return out;
}

const read = (root: string, rel: string) => fs.readFileSync(path.join(root, rel));
const same = (a: string, b: string) => fs.existsSync(a) && fs.existsSync(b) && fs.readFileSync(a).equals(fs.readFileSync(b));

function changedPaths(id: number) {
  const { base, work } = dirs(id);
  const before = new Set(walk(base)), after = new Set(walk(work));
  return [...new Set([...before, ...after])].sort().flatMap(rel => {
    const kind: FileChange['kind'] | null = !before.has(rel) ? 'added' : !after.has(rel) ? 'deleted'
      : same(path.join(base, rel), path.join(work, rel)) ? null : 'modified';
    return kind ? [{ path: rel, kind }] : [];
  });
}
export const countChanges = (id: number) => changedPaths(id).length;

export function changes(id: number): FileChange[] {
  const { base, work } = dirs(id);
  return changedPaths(id).map(c => {
    const a = c.kind === 'added' ? Buffer.alloc(0) : read(base, c.path);
    const b = c.kind === 'deleted' ? Buffer.alloc(0) : read(work, c.path);
    const binary = a.length > MAX_FILE || b.length > MAX_FILE || !isText(a) || !isText(b);
    return { ...c, binary, diff: binary ? [] : diffLines(a.toString('utf8'), b.toString('utf8')) };
  });
}

/** Copy the reviewed changes to the project, or to workspace/<id> when there is no project. */
export function apply(m: Mission): string {
  const { base, work } = dirs(m.id);
  const target = m.projectPath || path.join(OUTPUT_DIR, String(m.id));
  fs.mkdirSync(target, { recursive: true });
  const real = fs.realpathSync(target);
  const list = changedPaths(m.id);
  // Check everything first so that a conflict leaves the project untouched.
  const planned = list.map(c => {
    const dest = resolveIn(real, c.path);
    const conflict = c.kind === 'added'
      ? fs.existsSync(dest) && !same(dest, path.join(work, c.path))
      : !same(dest, path.join(base, c.path));
    if (conflict) throw new Error(`${c.path} changed since the mission started. Nothing was applied.`);
    return { ...c, dest };
  });
  for (const c of planned) {
    if (c.kind === 'deleted') fs.rmSync(c.dest);
    else {
      fs.mkdirSync(path.dirname(c.dest), { recursive: true });
      fs.copyFileSync(path.join(work, c.path), c.dest);
    }
  }
  return real;
}
