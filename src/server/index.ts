import { PORT, providers, SANDBOX } from './config.ts';
import { createServer } from './app.ts';
import { flush } from './db.ts';
import { recover } from './engine.ts';

createServer(PORT).listen(PORT, '127.0.0.1', () => {
  console.log(`AgentMap: http://localhost:${PORT}`);
  console.log(`Models: ${providers.map(p => p.id).join(', ') || 'none (add a key to .env)'}. Commands: ${SANDBOX}.`);
  recover();
});
for (const signal of ['SIGINT', 'SIGTERM'] as const) process.on(signal, () => { flush(); process.exit(0); });
