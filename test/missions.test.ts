import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fakeModel, roleOf, toolResults, type Request, type Turn } from './fake-model.ts';
import { startApp, temp } from './helpers.ts';

async function setup(script: (r: Request) => Turn) {
  const model = await fakeModel(script);
  const app = await startApp(model.url);
  return { model, app, done: async () => { await app.stop(); model.close(); fs.rmSync(app.dir, { recursive: true, force: true }); } };
}

test('a planned team edits a copy of the project and waits for your review', async () => {
  const { model, app, done } = await setup(r => {
    if (r.messages[1].content!.includes('JSON array')) return { content: 'Plan:\n[{"id":"a1","role":"Coder","task":"fix it","deps":[]},{"id":"a2","role":"Tester","task":"check it","deps":["a1"]}]' };
    const step = toolResults(r).length;
    if (roleOf(r) === 'Coder') return [{ calls: [['edit_file', { path: 'app.js', old: '1 - 1', new: '1 + 1' }], ['post_note', { text: 'fixed app.js' }]] as [string, object][] }, { content: 'Fixed.' }][step / 2];
    if (roleOf(r) === 'Tester') return step ? { content: 'Checked.' } : { calls: [['read_file', { path: '.env' }]] };
    return { calls: [['verdict', { approved: true, summary: 'All good.' }]] };
  });
  try {
    const project = temp();
    fs.writeFileSync(path.join(project, 'app.js'), 'const two = 1 - 1;\n');
    fs.writeFileSync(path.join(project, '.env'), 'SECRET=hunter2\n');
    const { body } = await app.post('/api/missions', { goal: 'Fix the sum', mode: 'team', projectPath: project });
    await app.until(body.id, m => m.status === 'draft');
    await app.post(`/api/missions/${body.id}/start`);
    const m = await app.until(body.id, m => m.status === 'review');
    assert.deepEqual(m.agents.map(a => a.status), ['done', 'done', 'done']);
    assert.equal(m.result, 'All good.');
    assert.equal(m.notes.length, 1);
    assert.equal(fs.readFileSync(path.join(project, 'app.js'), 'utf8'), 'const two = 1 - 1;\n', 'untouched before approval');
    assert.ok(!JSON.stringify(model.seen).includes('hunter2'), 'secrets never reach the model');
    const diff = await (await fetch(`${app.url}/api/missions/${body.id}/diff`)).json() as any;
    assert.ok(diff[0].diff.includes('-const two = 1 - 1;') && diff[0].diff.includes('+const two = 1 + 1;'));
    assert.equal((await app.post(`/api/missions/${body.id}/apply`)).status, 200);
    assert.equal(fs.readFileSync(path.join(project, 'app.js'), 'utf8'), 'const two = 1 + 1;\n');
    assert.equal(fs.readFileSync(path.join(project, '.env'), 'utf8'), 'SECRET=hunter2\n');
    fs.rmSync(project, { recursive: true, force: true });
  } finally { await done(); }
});

test('applying stops if the project changed in the meantime', async () => {
  const { app, done } = await setup(r => toolResults(r).length ? { content: 'ok' } : { calls: [['write_file', { path: 'a.txt', content: 'agent' }]] });
  try {
    const project = temp();
    fs.writeFileSync(path.join(project, 'a.txt'), 'before');
    const { body } = await app.post('/api/missions', { goal: 'x', projectPath: project });
    await app.until(body.id, m => m.status === 'review');
    fs.writeFileSync(path.join(project, 'a.txt'), 'mine');
    const res = await app.post(`/api/missions/${body.id}/apply`);
    assert.equal(res.status, 400);
    assert.equal(fs.readFileSync(path.join(project, 'a.txt'), 'utf8'), 'mine');
    fs.rmSync(project, { recursive: true, force: true });
  } finally { await done(); }
});

test('commands wait for permission and do not see your keys', async () => {
  const { model, app, done } = await setup(r => toolResults(r).length ? { content: 'ok' } : { calls: [['run_command', { command: 'echo key=$GROQ_API_KEY; echo ran' }]] });
  try {
    await app.stop();
    const withKey = await startApp(model.url, app.dir, { GROQ_API_KEY: 'sk-secret', GROQ_URL: model.url });
    const { body } = await withKey.post('/api/missions', { goal: 'run', provider: 'ollama' });
    const asked = await withKey.until(body.id, m => m.agents[0].ask);
    assert.equal(asked.agents[0].ask!.type, 'command');
    await withKey.post(`/api/missions/${body.id}/agents/a1/answer`, { approve: true });
    await withKey.until(body.id, m => m.status === 'done');
    const output = toolResults(model.seen.at(-1)!)[0];
    assert.match(output, /Exit code 0\nkey=\nran/);
    await withKey.stop();
  } finally { await done(); }
});

test('the reviewer sends work back, and a finished agent gets the feedback', async () => {
  let reviews = 0;
  const { model, app, done } = await setup(r => {
    if (roleOf(r) !== 'Reviewer') return { content: r.messages.some(m => m.content?.includes('sent your work back')) ? 'second draft' : 'first draft' };
    return ++reviews === 1
      ? { calls: [['verdict', { approved: false, summary: '', fixes: [{ agent: 'a1', problem: 'too short' }] }]] }
      : { calls: [['verdict', { approved: true, summary: 'final' }]] };
  });
  try {
    const { body } = await app.post('/api/missions', { goal: 'write', mode: 'manual', agents: [{ id: 'a1', role: 'Writer', task: 'write' }] });
    const m = await app.until(body.id, m => m.status === 'done');
    assert.equal(m.round, 1);
    assert.equal(m.agents[0].result, 'second draft');
    assert.equal(m.result, 'final');
    assert.ok(model.seen.some(r => r.messages.some(x => x.content?.includes('too short'))));
  } finally { await done(); }
});

test('a failed agent can be skipped or retried instead of stalling the team', async () => {
  let broken = true;
  const { app, done } = await setup(r => roleOf(r) === 'Flaky' && broken ? { status: 500 } : { content: 'ok' });
  try {
    const agents = [{ id: 'a1', role: 'Flaky', task: 't' }, { id: 'a2', role: 'Next', task: 't', deps: ['a1'] }];
    for (const verb of ['skip', 'retry']) {
      broken = true;
      const { body } = await app.post('/api/missions', { goal: 'g', mode: 'manual', review: false, agents });
      await app.until(body.id, m => m.agents[0].status === 'failed');
      broken = false;
      await app.post(`/api/missions/${body.id}/agents/a1/${verb}`);
      const m = await app.until(body.id, m => m.status === 'done');
      assert.deepEqual(m.agents.map(a => a.status), [verb === 'skip' ? 'skipped' : 'done', 'done']);
    }
  } finally { await done(); }
});

test('long results reach the next agent in full through read_result', async () => {
  const long = 'A'.repeat(9000) + 'THE_END';
  const { model, app, done } = await setup(r => {
    if (roleOf(r) === 'Long') return { content: long };
    return toolResults(r).length ? { content: 'ok' } : { calls: [['read_result', { agent: 'a1', offset: 8000 }]] };
  });
  try {
    const { body } = await app.post('/api/missions', { goal: 'g', mode: 'manual', review: false, agents: [{ id: 'a1', role: 'Long', task: 't' }, { id: 'a2', role: 'Reader', task: 't', deps: ['a1'] }] });
    await app.until(body.id, m => m.status === 'done');
    assert.ok(toolResults(model.seen.at(-1)!)[0].includes('THE_END'));
  } finally { await done(); }
});

test('a restart continues a mission that was waiting for you', async () => {
  const { model, app, done } = await setup(r => toolResults(r).length ? { content: 'ok' } : { calls: [['ask_user', { question: 'Which colour?' }]] });
  try {
    const { body } = await app.post('/api/missions', { goal: 'paint' });
    await app.until(body.id, m => m.agents[0].ask);
    await app.stop();
    const again = await startApp(model.url, app.dir);
    await again.until(body.id, m => m.status === 'done');
    assert.ok(toolResults(model.seen.at(-1)!)[0].includes('Interrupted'));
    await again.stop();
  } finally { await done(); }
});

test('other sites and unsafe plans are refused', async () => {
  const { app, done } = await setup(() => ({ content: 'ok' }));
  try {
    const cross = await fetch(app.url + '/api/missions', { method: 'POST', headers: { 'content-type': 'application/json', origin: 'https://evil.example' }, body: '{"goal":"x"}' });
    assert.equal(cross.status, 403);
    assert.equal((await fetch(app.url + '/api/missions', { method: 'POST', headers: { 'content-type': 'text/plain' }, body: '{}' })).status, 415);
    const circle = await app.post('/api/missions', { goal: 'x', mode: 'manual', agents: [{ id: 'a', task: 't', deps: ['b'] }, { id: 'b', task: 't', deps: ['a'] }] });
    assert.match(circle.body.error, /circle/);
    assert.equal((await fetch(app.url + '/..%2F..%2Fpackage.json')).headers.get('content-type')?.includes('json'), false);
  } finally { await done(); }
});

test('files that cannot be shown need an explicit yes, and discard really discards', async () => {
  const { app, done } = await setup(r => toolResults(r).length ? { content: 'ok' } : { calls: [['write_file', { path: 'x.js', content: 'a\u0000b' }]] });
  try {
    const { body } = await app.post('/api/missions', { goal: 'x' });
    await app.until(body.id, m => m.status === 'review');
    assert.match((await app.post(`/api/missions/${body.id}/apply`)).body.error, /cannot be shown/);
    await app.post(`/api/missions/${body.id}/discard`);
    assert.deepEqual(await (await fetch(`${app.url}/api/missions/${body.id}/diff`)).json(), []);
  } finally { await done(); }
});
