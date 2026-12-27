import { useState } from 'react';
import type { Meta } from '../shared/types.ts';
import { post, tokens } from './api.ts';

export function Models({ meta }: { meta: Meta }) {
  const [prompt, setPrompt] = useState('');
  const [busy, setBusy] = useState(false);
  const [out, setOut] = useState<{ id: string; text: string; tokens: number; seconds: number }[]>([]);
  return (
    <div className="models">
      <h1>Models and usage</h1>
      <div className="cards">
        {meta.providers.map(p => (
          <article className="card" key={p.id}>
            <strong>{p.id}</strong><small>{p.model}</small>
            <div className="big-number">{tokens(p.used)} <small>tokens today</small></div>
            {p.limit > 0 && <div className="bar"><i style={{ width: Math.min(100, (p.used / p.limit) * 100) + '%' }} /></div>}
            <small>{p.requests} requests, {p.errors} failed or stopped</small>
          </article>
        ))}
        {!meta.providers.length && <p className="hint">No model is set up yet.</p>}
      </div>
      {meta.providers.length > 0 && <form className="form" onSubmit={async e => {
        e.preventDefault();
        setBusy(true);
        setOut((await post<typeof out>('/api/compare', { prompt, ids: meta.providers.map(p => p.id) })) ?? []);
        setBusy(false);
      }}>
        <h2>Compare models</h2>
        <textarea rows={3} value={prompt} onChange={e => setPrompt(e.target.value)} placeholder="One prompt, sent to up to three models" aria-label="Prompt to compare" />
        <button className="primary" disabled={busy || !prompt.trim()}>{busy ? 'Running…' : 'Compare'}</button>
      </form>}
      <div className="cards">{out.map(o => <article className="card" key={o.id}><strong>{o.id}</strong><pre>{o.text}</pre><small>{o.tokens} tokens, {o.seconds} s</small></article>)}</div>
    </div>
  );
}
