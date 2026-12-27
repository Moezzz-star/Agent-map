import { spawn } from 'node:child_process';
import { SANDBOX, SANDBOX_IMAGE } from './config.ts';

const MAX_OUTPUT = 6000;

/** Run a command in the mission's copy. Keys and other environment variables are not passed on. */
export function runCommand(command: string, cwd: string, signal: AbortSignal, timeout = 90_000): Promise<string> {
  const name = `agentmap-${process.pid}-${Date.now()}`;
  const keep = ['PATH', 'HOME', 'LANG', 'SystemRoot', 'TEMP', 'TMPDIR'];
  const env = Object.fromEntries(keep.flatMap(k => (process.env[k] ? [[k, process.env[k]!]] : [])));
  const user = process.getuid ? ['--user', `${process.getuid()}:${process.getgid!()}`] : [];
  const child = SANDBOX === 'docker'
    ? spawn('docker', ['run', '--rm', '--name', name, '--network', 'none', '--memory', '1g', '--cpus', '2', '--pids-limit', '256',
        '--cap-drop', 'ALL', '--security-opt', 'no-new-privileges', ...user, '-e', 'HOME=/tmp', '-v', `${cwd}:/work`, '-w', '/work',
        SANDBOX_IMAGE, 'sh', '-c', command], { env })
    : spawn(command, { cwd, env, shell: true, detached: process.platform !== 'win32' });
  return new Promise(resolve => {
    let out = '', note = '';
    const add = (d: Buffer) => { out += d; if (out.length > MAX_OUTPUT * 2) out = out.slice(-MAX_OUTPUT); };
    child.stdout!.on('data', add);
    child.stderr!.on('data', add);
    const kill = (why: string) => {
      note = why;
      if (SANDBOX === 'docker') spawn('docker', ['kill', name], { stdio: 'ignore' }).on('error', () => {});
      try { if (process.platform === 'win32') child.kill(); else process.kill(-child.pid!, 'SIGKILL'); } catch { child.kill('SIGKILL'); }
    };
    const timer = setTimeout(() => kill('Timed out'), timeout);
    const stop = () => kill('Stopped');
    signal.addEventListener('abort', stop, { once: true });
    const end = (status: string) => {
      clearTimeout(timer);
      signal.removeEventListener('abort', stop);
      resolve(`${note || status}\n${out.slice(-MAX_OUTPUT) || '(no output)'}`);
    };
    child.on('error', e => end('Could not run: ' + e.message));
    child.on('close', code => end(`Exit code ${code}`));
  });
}
