import { providers, RETRY_MS, type Provider } from './config.ts';
import { count, usage, type Message, type ToolCall } from './db.ts';

export interface ToolDef {
  type: 'function';
  function: { name: string; description: string; parameters: object };
}
export interface Reply {
  text: string;
  calls: ToolCall[];
  tokens: number;
  truncated: boolean;
  provider: string;
}
export interface CallOptions {
  tools?: ToolDef[];
  signal?: AbortSignal;
  onText?: (part: string) => void;
}
export class ProviderError extends Error {
  status: number;
  retryAfter: number;
  tokens = 0;
  constructor(message: string, status = 0, retryAfter = 0) {
    super(message);
    this.status = status;
    this.retryAfter = retryAfter;
  }
}

export const estimate = (value: unknown) => Math.ceil(JSON.stringify(value).length / 4);

/** Drop old tool output until the conversation fits. Message order is kept, so tool calls stay paired. */
export function compact(messages: Message[], limit: number): Message[] {
  const out = messages.map(m => ({ ...m }));
  const toolIndexes = out.flatMap((m, i) => (m.role === 'tool' ? [i] : []));
  for (const i of toolIndexes.slice(0, -2)) {
    if (estimate(out) <= limit) return out;
    out[i].content = '[Older output removed to save space. Call the tool again if you need it.]';
  }
  // Large file contents inside earlier tool calls are the other big cost.
  for (const m of out.slice(0, -4)) {
    if (estimate(out) <= limit) break;
    m.tool_calls = m.tool_calls?.map(c => c.function.arguments.length > 600
      ? { ...c, function: { ...c.function, arguments: JSON.stringify({ omitted: 'large arguments from an earlier step' }) } }
      : c);
  }
  return out;
}

/** Gemini needs its thought signatures back; other providers reject the extra field. */
export function adapt(provider: Provider, messages: Message[]): Message[] {
  return messages.map(m => m.tool_calls ? {
    ...m,
    tool_calls: m.tool_calls.map(({ extra_content, ...call }, i) => provider.id !== 'gemini' ? call : {
      ...call,
      // A call made by another model has no signature; Google documents this placeholder.
      extra_content: extra_content ?? (i === 0 ? { google: { thought_signature: 'skip_thought_signature_validator' } } : undefined),
    }),
  } : m);
}

export async function call(p: Provider, messages: Message[], max: number, { tools, signal, onText }: CallOptions = {}): Promise<Reply> {
  const limit = AbortSignal.timeout(180_000);
  const body = JSON.stringify({
    model: p.model, messages: adapt(p, messages), max_tokens: max,
    ...(tools?.length && { tools }), stream: true, stream_options: { include_usage: true },
  });
  let text = '', tokens = 0, finish = '', sent = false;
  const calls: ToolCall[] = [];
  try {
    const res = await fetch(p.url + '/chat/completions', {
      method: 'POST', body,
      signal: signal ? AbortSignal.any([signal, limit]) : limit,
      headers: { 'content-type': 'application/json', authorization: 'Bearer ' + p.key },
    });
    if (!res.ok) {
      const detail = (await res.text()).slice(0, 300);
      throw new ProviderError(`${p.id} returned ${res.status}: ${detail}`, res.status, Number(res.headers.get('retry-after')) || 0);
    }
    sent = true;
    const read = (j: any) => {
      if (j.error) throw new ProviderError(`${p.id}: ${j.error.message || 'stream error'}`, 500);
      if (j.usage?.total_tokens) tokens = j.usage.total_tokens;
      const choice = j.choices?.[0];
      if (!choice) return;
      if (choice.finish_reason) finish = choice.finish_reason;
      const delta = choice.delta ?? choice.message ?? {};
      if (delta.content) { text += delta.content; onText?.(delta.content); }
      for (const [n, part] of (delta.tool_calls ?? []).entries()) {
        // Streams split one call into pieces; some providers omit the index.
        let at: number = part.index ?? (part.id ? calls.findIndex(c => c.id === part.id) : calls.length - 1);
        if (at < 0) at = calls.length + n;
        const c = (calls[at] ??= { id: '', type: 'function', function: { name: '', arguments: '' } });
        if (part.id) c.id = part.id;
        if (part.function?.name) c.function.name = part.function.name;
        if (part.function?.arguments) c.function.arguments += part.function.arguments;
        if (part.extra_content) c.extra_content = part.extra_content;
      }
    };
    if (res.headers.get('content-type')?.includes('event-stream')) {
      let buffer = '';
      const decoder = new TextDecoder();
      const line = (l: string) => { if (l.startsWith('data:') && !l.includes('[DONE]')) read(JSON.parse(l.slice(5))); };
      for await (const chunk of res.body!) {
        buffer += decoder.decode(chunk, { stream: true });
        const lines = buffer.split('\n');
        buffer = lines.pop()!;
        lines.forEach(line);
      }
      line(buffer);
    } else read(await res.json());
    const complete = calls.filter(c => c?.function.name);
    complete.forEach((c, i) => (c.id ||= `call_${Date.now().toString(36)}_${i}`));
    if (!text && !complete.length) throw new ProviderError(`${p.id} returned an empty answer`, 500);
    tokens ||= estimate(messages) + estimate([text, complete]);
    count(p.id, tokens, true);
    return { text, calls: complete, tokens, truncated: finish === 'length', provider: p.id };
  } catch (e) {
    const err = e instanceof ProviderError ? e : new ProviderError(`${p.id}: ${(e as Error).message}`);
    // A stopped or broken answer still used tokens.
    err.tokens = sent || signal?.aborted ? tokens || estimate(messages) + estimate(text) : 0;
    count(p.id, err.tokens, false);
    throw err;
  }
}

const sleep = (ms: number, signal?: AbortSignal) => new Promise<void>((resolve, reject) => {
  if (signal?.aborted) return reject(new Error('Stopped'));
  const stop = () => { clearTimeout(timer); reject(new Error('Stopped')); };
  const timer = setTimeout(() => { signal?.removeEventListener('abort', stop); resolve(); }, ms);
  signal?.addEventListener('abort', stop, { once: true });
});

/**
 * Try the preferred provider, retrying when it is busy, then fall back to the others.
 * `spent` reports tokens used by failed attempts.
 */
export async function ask(
  first: string, messages: Message[], budget: number,
  opts: CallOptions & { log: (m: string) => void; reset: () => void; spent: (tokens: number) => void },
): Promise<Reply> {
  const order = [...providers].sort((a, b) => Number(b.id === first) - Number(a.id === first));
  let last = 'No model is configured. Add a key to .env and restart.';
  for (const p of order) {
    if (p.limit && usage(p.id).tokens >= p.limit) { opts.log(p.id + ' reached your daily limit'); last = p.id + ' reached your daily limit'; continue; }
    for (let attempt = 0; attempt < 3; attempt++) {
      opts.reset();
      const input = compact(messages, p.context);
      const max = Math.max(256, Math.min(p.maxOutput, budget - estimate(input)));
      try {
        return await call(p, input, max, opts);
      } catch (e) {
        const err = e as ProviderError;
        opts.spent(err.tokens);
        if (opts.signal?.aborted) throw err;
        last = err.message;
        opts.log(last);
        const temporary = err.status === 429 || err.status >= 500 || err.status === 0;
        const wait = err.retryAfter * 1000 || RETRY_MS * 2 ** attempt;
        if (!temporary || attempt === 2 || wait > 60_000) break;
        await sleep(wait, opts.signal);
      }
    }
  }
  throw new ProviderError(last);
}
