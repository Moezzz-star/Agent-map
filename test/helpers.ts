import { spawn } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import type { Mission } from '../src/shared/types.ts';

export const temp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'agentmap-'));
const freePort = () => new Promise<number>(r => {
  const s = net.createServer().listen(0, () => { const { port } = s.address() as net.AddressInfo; s.close(() => r(port)); });
});

export async function startApp(modelUrl: string, dir = temp(), env: Record<string, string> = {}) {
  const port = await freePort();
  const child = spawn(process.execPath, ['src/server/index.ts'], {
    env: { PATH: process.env.PATH, HOME: process.env.HOME, SKIP_ENV: '1', DATA_DIR: path.join(dir, 'data'), OUTPUT_DIR: path.join(dir, 'out'),
      OLLAMA_MODEL: 'fake', OLLAMA_URL: modelUrl, PORT: String(port), SANDBOX: 'host', RETRY_MS: '1', ...env },
  });
  await new Promise<void>((resolve, reject) => {
    child.stdout.on('data', d => { if (String(d).includes('AgentMap:')) resolve(); });
    child.on('exit', code => reject(new Error('Server exited with ' + code)));
  });
  const url = `http://127.0.0.1:${port}`;
  const post = async (p: string, body: unknown = {}) => {
    const res = await fetch(url + p, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    return { status: res.status, body: (await res.json()) as any };
  };
  const mission = async (id: number): Promise<Mission> => ((await (await fetch(url + '/api/state')).json()) as any).missions.find((m: Mission) => m.id === id);
  const until = async (id: number, test: (m: Mission) => unknown): Promise<Mission> => {
    for (let i = 0; i < 200; i++) {
      const m = await mission(id);
      if (m && test(m)) return m;
      await new Promise(r => setTimeout(r, 50));
    }
    throw new Error('Timed out: ' + JSON.stringify(await mission(id), null, 1));
  };
  const stop = async () => { if (child.exitCode === null) { const gone = new Promise(r => child.once('exit', r)); child.kill(); await gone; } };
  return { url, port, dir, post, mission, until, stop };
}
