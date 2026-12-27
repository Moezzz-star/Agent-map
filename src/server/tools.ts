import fs from 'node:fs';
import path from 'node:path';
import type { Agent, Ask, Mission } from '../shared/types.ts';
import { HAS_SEARCH, SANDBOX } from './config.ts';
import { runCommand } from './commands.ts';
import { decode, dirs, resolveIn, walk } from './project.ts';
import type { ToolDef } from './providers.ts';
import { fetchPage, search } from './web.ts';

export interface ToolContext {
  mission: Mission;
  agent: Agent;
  signal: AbortSignal;
  /** Wait for the person to answer. */
  ask: (ask: Ask) => Promise<{ approve: boolean; text: string }>;
  note: (text: string) => void;
}
type Args = Record<string, unknown>;
interface Tool {
  description: string;
  params: Record<string, string>;
  optional?: string[];
  when?: (m: Mission, a: Agent) => boolean;
  run: (args: Args, ctx: ToolContext) => Promise<string> | string;
}

const PAGE = 6000;
const str = (v: unknown, name: string) => {
  if (typeof v !== 'string') throw new Error(`"${name}" must be text`);
  return v;
};
const slice = (text: string, offset: unknown) => {
  const from = Math.max(0, Number(offset) || 0);
  const part = text.slice(from, from + PAGE);
  const left = text.length - from - part.length;
  return left > 0 ? `${part}\n[${left} more characters. Use offset ${from + PAGE}.]` : part;
};
const work = (ctx: ToolContext) => dirs(ctx.mission.id).work;
const file = (ctx: ToolContext, p: unknown) => resolveIn(work(ctx), str(p, 'path'));
const writes = (_: Mission, a: Agent) => a.kind === 'worker';

export const tools: Record<string, Tool> = {
  list_files: {
    description: 'List the project files.',
    params: {},
    run: (_, ctx) => walk(work(ctx)).slice(0, 300).join('\n') || 'The project is empty.',
  },
  read_file: {
    description: 'Read a file. Long files come in pages.',
    params: { path: 'Relative path', offset: 'Character to start from' },
    optional: ['offset'],
    run: (a, ctx) => slice(fs.readFileSync(file(ctx, a.path), 'utf8'), a.offset),
  },
  search_files: {
    description: 'Find a piece of text in the project files (not a regular expression).',
    params: { text: 'Text to find' },
    run: (a, ctx) => {
      const needle = str(a.text, 'text').toLowerCase();
      if (!needle) throw new Error('"text" is empty');
      const hits: string[] = [];
      for (const rel of walk(work(ctx))) {
        const full = path.join(work(ctx), rel);
        if (fs.statSync(full).size > 500_000) continue;
        fs.readFileSync(full, 'utf8').split('\n').forEach((l, i) => {
          if (hits.length < 40 && l.toLowerCase().includes(needle)) hits.push(`${rel}:${i + 1}: ${l.trim().slice(0, 160)}`);
        });
      }
      return hits.join('\n') || 'No matches.';
    },
  },
  write_file: {
    description: 'Create a file or replace all of it.',
    params: { path: 'Relative path', content: 'Full file content' },
    when: writes,
    run: (a, ctx) => {
      const full = file(ctx, a.path), content = str(a.content, 'content');
      fs.mkdirSync(path.dirname(full), { recursive: true });
      fs.writeFileSync(full, content);
      return `Saved ${a.path} (${content.length} characters).`;
    },
  },
  edit_file: {
    description: 'Replace one exact piece of a file. Prefer this to rewriting a file.',
    params: { path: 'Relative path', old: 'Exact text to replace, found once', new: 'Replacement' },
    when: writes,
    run: (a, ctx) => {
      const full = file(ctx, a.path), old = str(a.old, 'old');
      const parts = decode(fs.readFileSync(full)).split(old);
      if (!old || parts.length !== 2) throw new Error(`"old" must appear exactly once; it appears ${old ? parts.length - 1 : 0} times`);
      fs.writeFileSync(full, parts.join(str(a.new, 'new')));
      return 'Edited ' + a.path;
    },
  },
  delete_file: {
    description: 'Delete a file.',
    params: { path: 'Relative path' },
    when: writes,
    run: (a, ctx) => { fs.rmSync(file(ctx, a.path)); return 'Deleted ' + a.path; },
  },
  run_command: {
    description: SANDBOX === 'docker'
      ? 'Run a shell command in the project folder, in an isolated container without network. Use it to test your work.'
      : 'Run a shell command in the project folder. The person approves each one. Use it to test your work.',
    params: { command: 'Shell command' },
    when: m => m.allowCommands && SANDBOX !== 'off',
    run: async (a, ctx) => {
      const command = str(a.command, 'command');
      if (SANDBOX !== 'docker') {
        const answer = await ctx.ask({ type: 'command', text: command });
        if (!answer.approve) return 'The person did not allow this command.' + (answer.text ? ' They said: ' + answer.text : '');
      }
      return runCommand(command, work(ctx), ctx.signal);
    },
  },
  web_search: {
    description: 'Search the web.',
    params: { query: 'Search words' },
    when: m => m.allowWeb && HAS_SEARCH,
    run: (a, ctx) => search(str(a.query, 'query'), ctx.signal),
  },
  web_fetch: {
    description: 'Read a public web page.',
    params: { url: 'Full address', offset: 'Character to start from' },
    optional: ['offset'],
    when: m => m.allowWeb,
    run: async (a, ctx) => {
      const url = str(a.url, 'url');
      // With your files in reach, an address could carry them out, so you see each one first.
      if (ctx.mission.projectPath) {
        const answer = await ctx.ask({ type: 'fetch', text: url });
        if (!answer.approve) return 'The person did not allow this page.';
      }
      return slice(await fetchPage(url, ctx.signal), a.offset);
    },
  },
  post_note: {
    description: 'Share a short finding or decision with your teammates, such as a file name or an interface.',
    params: { text: 'The note' },
    when: (m, a) => m.agents.length > 1 && a.kind === 'worker',
    run: (a, ctx) => { ctx.note(str(a.text, 'text').slice(0, 600)); return 'Shared.'; },
  },
  read_notes: {
    description: 'Read the notes your teammates shared.',
    params: {},
    when: m => m.agents.length > 1,
    run: (_, ctx) => ctx.mission.notes.map(n => `${n.from}: ${n.text}`).join('\n') || 'No notes yet.',
  },
  read_result: {
    description: 'Read the full result of a teammate who finished.',
    params: { agent: 'Agent id, such as a1', offset: 'Character to start from' },
    optional: ['offset'],
    when: m => m.agents.length > 1,
    run: (a, ctx) => {
      const other = ctx.mission.agents.find(x => x.id === a.agent);
      if (!other?.result) throw new Error('That agent has no result yet');
      return slice(other.result, a.offset);
    },
  },
  ask_user: {
    description: 'Ask the person a question. Only when you cannot continue without their decision.',
    params: { question: 'One clear question' },
    when: writes,
    run: async (a, ctx) => 'The person answered: ' + (await ctx.ask({ type: 'question', text: str(a.question, 'question') })).text,
  },
};

export function toolDefs(m: Mission, a: Agent): ToolDef[] {
  return Object.entries(tools).filter(([, t]) => t.when?.(m, a) ?? true).map(([name, t]) => ({
    type: 'function',
    function: {
      name, description: t.description,
      parameters: {
        type: 'object',
        properties: Object.fromEntries(Object.entries(t.params).map(([k, d]) => [k, { type: k === 'offset' ? 'integer' : 'string', description: d }])),
        required: Object.keys(t.params).filter(k => !t.optional?.includes(k)),
      },
    },
  }));
}
