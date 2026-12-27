import { useEffect, useState } from 'react';
import type { Mission } from '../shared/types.ts';
import { tokens, useServer } from './api.ts';
import { Inbox } from './Inbox.tsx';
import { MissionView } from './MissionView.tsx';
import { Models } from './Models.tsx';
import { NewMission } from './NewMission.tsx';

export const STATUS: Record<Mission['status'], string> = {
  planning: 'Planning', draft: 'Plan to approve', running: 'Running', review: 'Review changes', done: 'Done', stopped: 'Stopped', failed: 'Failed',
};

export function App() {
  const { meta, missions, online } = useServer();
  // The address holds the page, so reload and back work.
  const [page, setPage] = useState(location.hash.slice(1) || 'new');
  useEffect(() => {
    const change = () => setPage(location.hash.slice(1) || 'new');
    addEventListener('hashchange', change);
    return () => removeEventListener('hashchange', change);
  }, []);
  const go = (p: string | number) => { location.hash = String(p); };
  const mission = missions.find(m => String(m.id) === page);

  return (
    <div className="app">
      <nav className="sidebar">
        <div className="brand">AgentMap</div>
        <button className="primary" onClick={() => go('new')}>New mission</button>
        <ul className="missions">
          {missions.map(m => (
            <li key={m.id}>
              <button className={m === mission ? 'active' : ''} onClick={() => go(m.id)}>
                <span className="goal">{m.goal}</span>
                <span className="sub"><i className={'dot ' + m.status} />{STATUS[m.status]} · {tokens(m.used)} tokens</span>
              </button>
            </li>
          ))}
        </ul>
        <button className={page === 'models' ? 'active' : ''} onClick={() => go('models')}>Models and usage</button>
      </nav>
      <main>
        {!online && <div className="banner">Lost connection to the server. Retrying…</div>}
        <Inbox missions={missions} open={go} />
        {page === 'models' ? <Models meta={meta} />
          : mission ? <MissionView key={mission.id} mission={mission} meta={meta} />
          : <NewMission meta={meta} open={go} />}
      </main>
    </div>
  );
}
