import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { temp } from './helpers.ts';

process.env.SKIP_ENV = '1';
process.env.SANDBOX = 'off';
process.env.DATA_DIR = temp();
const { resolveIn, diffLines, walk, decode } = await import('../src/server/project.ts');
const { isPrivate, fetchPage, toText } = await import('../src/server/web.ts');
const { compact, adapt, estimate } = await import('../src/server/providers.ts');

test('agents cannot leave the project or read secrets', () => {
  const root = fs.realpathSync(temp());
  fs.symlinkSync('/etc', path.join(root, 'link'));
  for (const bad of ['../x', '/etc/passwd', 'link/passwd', '.env', 'sub/.env.local', '.git/config', '.Git/hooks/pre-commit', '.git./config', 'key.pem']) assert.throws(() => resolveIn(root, bad), bad);
  assert.equal(resolveIn(root, 'src/a.ts'), path.join(root, 'src/a.ts'));
});

test('private network addresses are blocked', async () => {
  for (const ip of ['127.0.0.1', '10.1.2.3', '192.168.1.1', '169.254.169.254', '::1', '::ffff:127.0.0.1', 'fd00::1']) assert.ok(isPrivate(ip), ip);
  assert.ok(!isPrivate('93.184.216.34'));
  for (const url of ['http://127.0.0.1:3000/', 'http://[::1]/', 'http://localhost/', 'http://2130706433/', 'file:///etc/passwd'])
    await assert.rejects(async () => fetchPage(url, new AbortController().signal), url);
});

test('diffs show only what changed', () => {
  assert.deepEqual(diffLines('a\nb\nc\n', 'a\nB\nc\n'), ['@ line 1', ' a', '-b', '+B', ' c']);
  assert.deepEqual(diffLines('', 'x\n'), ['@ line 1', '+x']);
});

test('long conversations are shortened without losing tool pairs', () => {
  const chat: any[] = [{ role: 'user', content: 'goal' }];
  for (let i = 0; i < 6; i++) chat.push(
    { role: 'assistant', content: null, tool_calls: [{ id: 'c' + i, type: 'function', function: { name: 'read_file', arguments: '{}' } }] },
    { role: 'tool', tool_call_id: 'c' + i, content: 'x'.repeat(4000) });
  const out = compact(chat, 3000);
  assert.equal(out.length, chat.length);
  assert.ok(estimate(out) < 3000);
  assert.equal(out.at(-1)!.content!.length, 4000);
  assert.equal(chat[2].content.length, 4000, 'the original is kept');
});

test('Gemini signatures are kept for Gemini and removed for others', () => {
  const chat: any[] = [{ role: 'assistant', content: null, tool_calls: [{ id: '1', type: 'function', function: { name: 'f', arguments: '{}' }, extra_content: { google: { thought_signature: 's' } } }] }];
  assert.ok(!('extra_content' in adapt({ id: 'groq' } as any, chat)[0].tool_calls![0]));
  assert.deepEqual(adapt({ id: 'gemini' } as any, chat)[0].tool_calls![0].extra_content, { google: { thought_signature: 's' } });
});

test('a listing that is too long is an error, never a partial list', () => {
  const root = temp();
  for (let i = 0; i <= 3000; i++) fs.writeFileSync(path.join(root, 'f' + i), '');
  assert.throws(() => walk(root), /More than 3000/);
});

test('pipes and non-UTF-8 files are refused', { skip: process.platform === 'win32' }, async () => {
  const root = fs.realpathSync(temp());
  (await import('node:child_process')).execFileSync('mkfifo', [path.join(root, 'pipe')]);
  assert.throws(() => resolveIn(root, 'pipe'), /regular file/);
  assert.throws(() => decode(Buffer.from([0x4a, 0xe9])));
});

test('hostile pages are converted quickly', () => {
  assert.equal(toText('<p>a</p><script>x()</script><b>b</b>'), 'a\nb');
  const start = Date.now();
  for (const page of ['<', '<script', '\n ', '</p', '&']) toText(page.repeat(200_000));
  assert.ok(Date.now() - start < 3000);
});
