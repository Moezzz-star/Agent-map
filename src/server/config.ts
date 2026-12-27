import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

const envFile = path.join(ROOT, '.env');
if (!process.env.SKIP_ENV && fs.existsSync(envFile)) {
  for (const line of fs.readFileSync(envFile, 'utf8').split('\n')) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
    if (m && m[2] && !process.env[m[1]]) process.env[m[1]] = m[2];
  }
}
const E = process.env;

export const PORT = Number(E.PORT) || 3000;
export const DATA_DIR = path.resolve(E.DATA_DIR || path.join(ROOT, 'data'));
export const OUTPUT_DIR = path.resolve(E.OUTPUT_DIR || path.join(ROOT, 'workspace'));

export interface Provider {
  id: string; url: string; key: string; model: string;
  /** Tokens per day, 0 for no limit. */
  limit: number;
  /** Older tool output is dropped above this size, to fit free-tier limits. */
  context: number;
  maxOutput: number;
}

const table: [string, string, string | undefined, string | undefined, number, number][] = [
  ['groq', 'https://api.groq.com/openai/v1', E.GROQ_API_KEY, 'openai/gpt-oss-120b', 5000, 2500],
  ['gemini', 'https://generativelanguage.googleapis.com/v1beta/openai', E.GEMINI_API_KEY, 'gemini-3.5-flash-lite', 60000, 8000],
  ['openrouter', 'https://openrouter.ai/api/v1', E.OPENROUTER_API_KEY, 'nvidia/nemotron-3-ultra-550b-a55b:free', 30000, 8000],
  ['ollama', E.OLLAMA_URL || 'http://127.0.0.1:11434/v1', E.OLLAMA_MODEL && 'none', E.OLLAMA_MODEL, 6000, 3000],
];

export const providers: Provider[] = table.filter(p => p[2]).map(([id, url, key, model, context, maxOutput]) => {
  const P = id.toUpperCase();
  return {
    id, url: E[P + '_URL'] || url, key: key!, model: E[P + '_MODEL'] || model!,
    limit: Number(E[P + '_DAILY_TOKENS']) || 0,
    context: Number(E[P + '_CONTEXT_TOKENS']) || context,
    maxOutput: Number(E[P + '_MAX_OUTPUT']) || maxOutput,
  };
});

function detectSandbox(): 'docker' | 'host' | 'off' {
  const want = E.SANDBOX;
  if (want === 'docker' || want === 'host' || want === 'off') return want;
  try { execFileSync('docker', ['info'], { stdio: 'ignore', timeout: 5000 }); return 'docker'; } catch { return 'host'; }
}
export const SANDBOX = detectSandbox();
export const SANDBOX_IMAGE = E.SANDBOX_IMAGE || 'node:22-alpine';
export const TAVILY_KEY = E.TAVILY_API_KEY || '';
export const SEARXNG_URL = E.SEARXNG_URL || '';
export const HAS_SEARCH = Boolean(TAVILY_KEY || SEARXNG_URL);
/** Base wait between retries. Tests set it low. */
export const RETRY_MS = E.RETRY_MS === undefined ? 2000 : Number(E.RETRY_MS);
