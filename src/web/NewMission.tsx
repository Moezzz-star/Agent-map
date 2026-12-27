import { useState } from 'react';
import type { Meta } from '../shared/types.ts';
import { post } from './api.ts';

const EXAMPLES = [
  'Build a small to-do web page with tests for its logic',
  'Find bugs in this project, fix the worst one and add a test',
  'Compare three free hosting options for a student project',
];

export function NewMission({ meta, open }: { meta: Meta; open: (id: number) => void }) {
  const [goal, setGoal] = useState('');
  const [mode, setMode] = useState<'team' | 'solo' | 'manual'>('team');
  const [provider, setProvider] = useState('');
  const [budget, setBudget] = useState(60_000);
  const [projectPath, setProjectPath] = useState('');
  const [allowWeb, setWeb] = useState(true);
  const [allowCommands, setCommands] = useState(true);
  const [busy, setBusy] = useState(false);

  async function submit() {
    setBusy(true);
    const agents = mode === 'manual' ? [{ id: 'a1', role: 'Agent', task: goal, deps: [] }] : undefined;
    // "manual" opens a one-agent draft to build on.
    const res = await post<{ id: number }>('/api/missions', { goal, mode: mode === 'manual' ? 'draft' : mode, provider, budget, projectPath, allowWeb, allowCommands, agents });
    setBusy(false);
    if (res) open(res.id);
  }

  return (
    <form className="new" onSubmit={e => { e.preventDefault(); void submit(); }}>
      <h1>What should your agents do?</h1>
      {!meta.providers.length && <div className="banner">No model is set up. Copy .env.example to .env, add a key, then restart.</div>}
      <textarea rows={4} required value={goal} onChange={e => setGoal(e.target.value)} placeholder="Describe the goal" aria-label="Goal" />
      <div className="row">{EXAMPLES.map(x => <button type="button" className="chip" key={x} onClick={() => setGoal(x)}>{x}</button>)}</div>

      <fieldset className="segments">
        <legend>How</legend>
        {([['team', 'Plan a team', 'A planner proposes agents. You edit, then start.'], ['manual', 'Build a team', 'Draw the agents and links yourself.'], ['solo', 'One agent', 'Start right away.']] as const).map(([value, label, hint]) => (
          <label key={value} className={mode === value ? 'on' : ''}>
            <input type="radio" name="mode" checked={mode === value} onChange={() => setMode(value)} />
            <strong>{label}</strong><span>{hint}</span>
          </label>
        ))}
      </fieldset>

      <label>Project folder <span className="hint">optional. Agents work on a copy and you review every change.</span>
        <input value={projectPath} onChange={e => setProjectPath(e.target.value)} placeholder="/path/to/your/project" spellCheck={false} />
      </label>
      <div className="row">
        <label>Model
          <select value={provider} onChange={e => setProvider(e.target.value)}>
            {meta.providers.map(p => <option key={p.id} value={p.id}>{p.id}: {p.model}</option>)}
          </select>
        </label>
        <label>Token budget<input type="number" min={2000} step={2000} value={budget} onChange={e => setBudget(Number(e.target.value))} /></label>
      </div>
      <div className="row">
        <label className="check"><input type="checkbox" checked={allowWeb} onChange={e => setWeb(e.target.checked)} />Web{!meta.search && ' (reading pages only, no search key)'}</label>
        <label className="check"><input type="checkbox" checked={allowCommands && meta.sandbox !== 'off'} disabled={meta.sandbox === 'off'} onChange={e => setCommands(e.target.checked)} />Run commands {meta.sandbox === 'docker' ? '(in Docker, no network)' : meta.sandbox === 'host' ? '(on your computer, you approve each)' : '(turned off)'}</label>
      </div>
      <button className="primary big" disabled={busy || !meta.providers.length || !goal.trim()}>{mode === 'solo' ? 'Start agent' : mode === 'team' ? 'Plan the team' : 'Open the builder'}</button>
    </form>
  );
}
