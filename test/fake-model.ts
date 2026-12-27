/** A scripted stand-in for a model provider, so tests need no API key. */
import http from 'node:http';

export interface Turn { content?: string; calls?: [string, object][]; status?: number; finish?: string }
export interface Request { messages: { role: string; content: string | null }[]; tools?: { function: { name: string } }[] }

export async function fakeModel(script: (request: Request) => Turn) {
  const seen: Request[] = [];
  let n = 0;
  const server = http.createServer(async (req, res) => {
    let body = '';
    for await (const c of req) body += c;
    const request: Request = JSON.parse(body);
    seen.push(request);
    const turn = script(request);
    if (turn.status) { res.statusCode = turn.status; return res.end('broken'); }
    const tool_calls = turn.calls?.map(([name, args]) => ({ id: 'c' + ++n, type: 'function', function: { name, arguments: JSON.stringify(args) } }));
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify({ choices: [{ message: { content: turn.content ?? '', tool_calls }, finish_reason: turn.finish ?? 'stop' }], usage: { total_tokens: 100 } }));
  });
  await new Promise<void>(r => server.listen(0, '127.0.0.1', r));
  const url = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  return { url, seen, close: () => server.close() };
}

export const roleOf = (r: Request) => r.messages[1]?.content?.match(/Your role: (.+)/)?.[1] ?? '';
export const toolResults = (r: Request) => r.messages.filter(m => m.role === 'tool').map(m => m.content!);
