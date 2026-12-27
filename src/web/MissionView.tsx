import { useEffect, useMemo, useState } from 'react';
import type { FileChange, Meta, Mission, MissionEvent } from '../shared/types.ts';
import { post, tokens } from './api.ts';
import { STATUS } from './App.tsx';
import { Graph, LABEL, layout, type View } from './graph.tsx';
import { Markdown } from './Markdown.tsx';

type Tab = 'agent' | 'timeline' | 'notes' | 'result';

export function MissionView({ mission: m, meta }: { mission: Mission; meta: Meta }) {
  const url = `/api/missions/${m.id}/`;
  const [selected, select] = useState<string>();
  const [tab, setTab] = useState<Tab>('timeline');
  const [plan, setPlan] = useState<View[]>([]);
  const [review, setReview] = useState(m.review);
  /** Index of the event being replayed, or null for now. */
  const [at, setAt] = useState<number | null>(null);
  const draft = m.status === 'draft';

  // While editing, your copy of the plan wins over the server's.
  useEffect(() => { if (draft) setPlan(m.agents); }, [draft, m.id]);
  useEffect(() => { if (m.status === 'review' || m.status === 'done') { setTab('result'); setAt(null); } }, [m.status]);

  const agents: View[] = useMemo(() => {
    if (draft) return plan;
    if (at === null) return m.agents;
    const past = new Map<string, MissionEvent['status']>();
    for (const e of m.events.slice(0, at + 1)) if (e.agent && e.status) past.set(e.agent, e.status);
    return m.agents.map(a => ({ ...a, status: past.get(a.id) ?? 'waiting', live: '', used: 0 }));
  }, [draft, plan, m, at]);

  const save = (next: View[]) => {
    setPlan(next);
    void post(url + 'plan', { agents: next, review });
  };
  const addAgent = () => {
    let n = 1;
    while (plan.some(a => a.id === 'a' + n)) n++;
    const places = [...layout(plan).values()];
    const position = { x: 0, y: places.length ? Math.max(...places.map(p => p.y)) + 170 : 0 };
    save([...plan, { id: 'a' + n, role: 'Worker', task: 'Describe what this agent should do', deps: [], provider: '', position }]);
    select('a' + n);
    setTab('agent');
  };
  const agent = agents.find(a => a.id === selected);
  const pick = (id?: string) => { select(id); if (id) setTab('agent'); };
  const resultTab = m.status === 'review' || m.result;

  return (
    <div className="mission">
      <header>
        <div>
          <h1 title={m.goal}>{m.goal}</h1>
          <small><i className={'dot ' + m.status} />{STATUS[m.status]}{m.round > 0 && ` · review round ${m.round}`} · {tokens(m.used)} of {tokens(m.budget)} tokens{m.projectPath && ` · ${m.projectPath}`}</small>
          <div className="bar"><i style={{ width: Math.min(100, (m.used / m.budget) * 100) + '%' }} /></div>
        </div>
        <div className="row">
          {draft && <>
            <label className="check"><input type="checkbox" checked={review} onChange={e => { setReview(e.target.checked); void post(url + 'plan', { agents: plan, review: e.target.checked }); }} />Reviewer</label>
            <button onClick={addAgent} disabled={plan.length >= 6}>Add agent</button>
            <button className="primary" disabled={!plan.length} onClick={async () => { if (await post(url + 'plan', { agents: plan, review })) await post(url + 'start'); }}>Start team</button>
          </>}
          {(m.status === 'running' || m.status === 'planning') && <button onClick={() => post(url + 'stop')}>Stop</button>}
          {(m.status === 'stopped' || m.status === 'failed') && <button className="primary" onClick={() => post(url + 'resume')}>Resume</button>}
          <button onClick={() => { if (confirm('Delete this mission and its copy of the files?')) void post(url + 'delete'); }}>Delete</button>
        </div>
      </header>
      {m.error && <div className="banner">{m.error}</div>}

      <div className="split">
        <div className="canvas">
          {m.status === 'planning' && <div className="empty">The planner is choosing a team…</div>}
          {agents.length > 0 && <Graph agents={agents} selected={selected} select={pick} edit={draft ? save : undefined} />}
          {draft && <div className="tip">Drag from one card’s right dot to another to pass work along. Select a link and press Delete to remove it.</div>}
          {!draft && m.events.length > 1 && (
            <div className="replay">
              <input type="range" min={0} max={m.events.length - 1} value={at ?? m.events.length - 1} aria-label="Replay the mission"
                onChange={e => { const v = Number(e.target.value); setAt(v === m.events.length - 1 ? null : v); setTab('timeline'); }} />
              <span>{at === null ? 'Live' : new Date(m.events[at].t).toLocaleTimeString()}</span>
              {at !== null && <button onClick={() => setAt(null)}>Back to now</button>}
            </div>
          )}
        </div>

        <aside>
          <div className="tabs" role="tablist">
            {([['agent', 'Agent'], ['timeline', 'Timeline'], ['notes', `Notes${m.notes.length ? ` (${m.notes.length})` : ''}`], ...(resultTab ? [['result', m.status === 'review' ? `Changes (${m.changed})` : 'Result']] : [])] as [Tab, string][]).map(([id, label]) => (
              <button key={id} role="tab" aria-selected={tab === id} onClick={() => setTab(id)}>{label}</button>
            ))}
          </div>
          <div className="panel">
            {tab === 'agent' && (!agent ? <p className="hint">Select an agent on the map.</p>
              : draft ? <Editor key={agent.id} agent={agent} meta={meta} change={a => save(plan.map(x => (x.id === a.id ? a : x)))}
                  remove={() => { save(plan.filter(x => x.id !== agent.id).map(x => ({ ...x, deps: x.deps.filter(d => d !== agent.id) })))  ; select(undefined); }} />
              : <Detail mission={m} id={agent.id} />)}
            {tab === 'timeline' && <Timeline mission={m} events={at === null ? m.events : m.events.slice(0, at + 1)} />}
            {tab === 'notes' && (m.notes.length ? m.notes.map((n, i) => <article className="note" key={i}><small>{n.from}</small><p>{n.text}</p></article>) : <p className="hint">Agents share short findings here.</p>)}
            {tab === 'result' && <Result mission={m} />}
          </div>
        </aside>
      </div>
    </div>
  );
}

function Editor({ agent, meta, change, remove }: { agent: View; meta: Meta; change: (a: View) => void; remove: () => void }) {
  // Typing stays local and is saved when you leave the field.
  const [role, setRole] = useState(agent.role);
  const [task, setTask] = useState(agent.task);
  return (
    <div className="form">
      <label>Role<input value={role} maxLength={40} onChange={e => setRole(e.target.value)} onBlur={() => change({ ...agent, role: role.trim() || 'Worker' })} /></label>
      <label>Task<textarea rows={8} value={task} maxLength={1500} onChange={e => setTask(e.target.value)} onBlur={() => task.trim() && change({ ...agent, task })} /></label>
      <label>Model
        <select value={agent.provider} onChange={e => change({ ...agent, role, task: task.trim() || agent.task, provider: e.target.value })}>
          <option value="">Same as the mission</option>
          {meta.providers.map(p => <option key={p.id} value={p.id}>{p.id}: {p.model}</option>)}
        </select>
      </label>
      <button onClick={remove}>Remove agent</button>
    </div>
  );
}

function Detail({ mission, id }: { mission: Mission; id: string }) {
  const a = mission.agents.find(x => x.id === id);
  if (!a) return null;
  return (
    <>
      <h3>{a.role} <span className={'pill ' + a.status}>{LABEL[a.status]}</span></h3>
      <p>{a.task}</p>
      {a.live && <pre className="live">{a.live}</pre>}
      {a.error && <div className="banner">{a.error}</div>}
      {a.result && <><h4>Report</h4><Markdown text={a.result} /></>}
      <h4>Steps</h4>
      <Timeline mission={mission} events={mission.events.filter(e => e.agent === id)} />
    </>
  );
}

function Timeline({ mission, events }: { mission: Mission; events: MissionEvent[] }) {
  const name = (id?: string) => mission.agents.find(a => a.id === id)?.role;
  return (
    <ol className="timeline">
      {[...events].reverse().map((e, i) => (
        <li key={events.length - i} className={e.type}>
          <small>{new Date(e.t).toLocaleTimeString()} {name(e.agent)}</small>
          {e.detail ? <details><summary><code>{e.text}</code></summary><pre>{e.detail}</pre></details> : <span>{e.text}</span>}
        </li>
      ))}
    </ol>
  );
}

function Result({ mission: m }: { mission: Mission }) {
  const url = `/api/missions/${m.id}/`;
  const [files, setFiles] = useState<FileChange[]>();
  const [feedback, setFeedback] = useState('');
  useEffect(() => {
    if (m.changed) void fetch(url + 'diff').then(r => r.json()).then(setFiles);
  }, [m.status, m.changed]);
  return (
    <>
      {m.result && <><Markdown text={m.result} /><button onClick={() => navigator.clipboard.writeText(m.result!)}>Copy report</button></>}
      {m.outputPath && <p className="hint">Files saved to <code>{m.outputPath}</code></p>}
      {m.changed > 0 && files && <>
        <h4>{m.status === 'review' ? 'Proposed changes' : 'Changes'}</h4>
        {files.map(f => (
          <details key={f.path} open={files.length <= 3}>
            <summary><span className={'kind ' + f.kind}>{f.kind}</span> <code>{f.path}</code></summary>
            {f.binary ? <p className="hint">Cannot be shown: binary, not UTF-8 or very large. Check it before applying.</p>
              : <pre className="diff">{f.diff.map((l, i) => <span key={i} className={l[0] === '+' ? 'add' : l[0] === '-' ? 'del' : l[0] === '@' ? 'at' : ''}>{l + '\n'}</span>)}</pre>}
          </details>
        ))}
      </>}
      {(m.status === 'review' || (m.status === 'done' && !m.outputPath)) && (
        <div className="form decide">
          {m.status === 'review' && <div className="row">
            <button className="primary" onClick={() => {
              const unseen = files?.filter(f => f.binary).map(f => f.path) ?? [];
              if (unseen.length && !confirm('These files cannot be shown here:\n' + unseen.join('\n') + '\n\nApply them anyway?')) return;
              void post(url + 'apply', { acceptUnseen: unseen.length > 0 });
            }}>{m.projectPath ? 'Apply to my project' : 'Save files'}</button>
            <button onClick={() => { if (confirm('Discard all changes?')) void post(url + 'discard'); }}>Discard</button>
          </div>}
          <textarea rows={3} value={feedback} onChange={e => setFeedback(e.target.value)} placeholder="Or say what should change" aria-label="Feedback" />
          <button disabled={!feedback.trim()} onClick={async () => { if (await post(url + 'revise', { feedback })) setFeedback(''); }}>Send back to the team</button>
        </div>
      )}
    </>
  );
}
