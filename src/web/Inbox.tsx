import { useState } from 'react';
import type { Agent, Mission } from '../shared/types.ts';
import { post } from './api.ts';

/** Everything that is blocked on you, from every mission. */
export function Inbox({ missions, open }: { missions: Mission[]; open: (id: number) => void }) {
  const items = missions.flatMap(m => m.status === 'running' ? m.agents.filter(a => a.ask || a.status === 'failed').map(a => ({ m, a })) : []);
  if (!items.length) return null;
  return (
    <section className="inbox" aria-label="Needs you">
      <h2>Needs you <span className="badge">{items.length}</span></h2>
      <div className="cards">{items.map(({ m, a }) => <Card key={`${m.id}:${a.id}:${a.ask?.text ?? a.error}`} mission={m} agent={a} open={open} />)}</div>
    </section>
  );
}

const TITLES = { command: 'wants to run a command', fetch: 'wants to read a page', question: 'has a question', budget: 'is out of budget' };

function Card({ mission, agent, open }: { mission: Mission; agent: Agent; open: (id: number) => void }) {
  const [text, setText] = useState('');
  const url = `/api/missions/${mission.id}/agents/${agent.id}/`;
  const answer = (approve: boolean) => post(url + 'answer', { approve, text });
  const ask = agent.ask;
  return (
    <article className="card">
      <button className="link" onClick={() => open(mission.id)}>Mission {mission.id}</button>
      <strong>{agent.role} {ask ? TITLES[ask.type] : 'failed'}</strong>
      {ask?.type === 'command' || ask?.type === 'fetch' ? <pre>{ask.text}</pre> : <p>{ask?.text ?? agent.error}</p>}
      {ask?.type === 'question' && <textarea rows={2} value={text} onChange={e => setText(e.target.value)} placeholder="Your answer" aria-label="Your answer" />}
      <div className="row">
        {!ask && <><button className="primary" onClick={() => post(url + 'retry')}>Retry</button><button onClick={() => post(url + 'skip')}>Skip this agent</button></>}
        {ask?.type === 'question' && <button className="primary" disabled={!text.trim()} onClick={() => answer(true)}>Send answer</button>}
        {(ask?.type === 'command' || ask?.type === 'fetch') && <><button className="primary" onClick={() => answer(true)}>Allow once</button><button onClick={() => answer(false)}>Don’t allow</button></>}
        {ask?.type === 'budget' && <><button className="primary" onClick={() => answer(true)}>Add tokens</button><button onClick={() => answer(false)}>Stop this agent</button></>}
      </div>
    </article>
  );
}
