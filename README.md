# AgentMap

Run a team of AI agents on free models. Watch what each one does on a map, answer them when they need you, and review every file change before it touches your project.

![A finished team with its proposed changes](docs/map.png)

## What it does
- **Plan a team, then edit it.** A planner proposes agents. Rename them, rewrite their tasks, pick a model for each, and drag links to set who waits for whom. Or build the team yourself.
- **Agents use tools.** They read, search and edit files, run commands to test their work, and search or read the web.
- **Teamwork.** Agents run in parallel, share short notes and hand results on. A reviewer checks the work and sends it back up to twice.
- **You stay in control.** Agents work on a copy of your project. You see the diff, then apply, discard or send it back.
- **Built for free tiers.** Token budgets, retries with waiting, fallback between Groq, Gemini, OpenRouter and Ollama, and trimming of old output to fit small limits.
- **Replay.** Drag the slider to see the state of the team at any step.

## Run it
Needs Node.js 22.18 or newer.

```bash
npm install
cp .env.example .env    # add one API key, or set OLLAMA_MODEL
npm run build
npm start               # http://localhost:3000
```

Pick a model that supports tool calling. Free model names change often; set `GROQ_MODEL`, `GEMINI_MODEL` or `OPENROUTER_MODEL` if a default stops working.

Web search needs `TAVILY_API_KEY` or a `SEARXNG_URL` with JSON output turned on. Without one, agents can still read pages.

## Safety
AgentMap runs what a language model asks for, and a file or web page can try to trick the model. Know what protects you and what does not.

| Action | Protection |
|---|---|
| Editing files | Done on a copy. Nothing changes until you apply. If you changed a file meanwhile, nothing is applied. |
| Commands, with Docker | Run in a container with no network, limited memory, and only the copy mounted. No approval needed. |
| Commands, without Docker | **Not isolated.** Each one runs as you, on your computer, after you approve it. Read it first. |
| Reading web pages | Private network addresses are blocked. With a project folder, you approve each address. |
| Secrets | `.env`, key files, `.git` and similar are not copied and agents' file tools cannot open them. This goes by file name, so a key written inside an ordinary file is still copied. |

- **File contents are sent to the model provider you use.** Do not point AgentMap at private code unless that is acceptable, or use Ollama.
- Without Docker, an approved command can read anything you can, including AgentMap's own `.env`.
- The server listens on your computer only and has no accounts. Do not expose it to a network.

Set `SANDBOX=docker`, `host` or `off` in `.env`. The default image is `node:22-alpine`; run `docker pull node:22-alpine` once, and set `SANDBOX_IMAGE` for other languages.

## How it works
```mermaid
flowchart LR
  UI[React map] -->|actions| S[Node server]
  S -->|changed missions| UI
  S --> E[Engine: plan, schedule, review]
  E --> M[Models]
  E --> T[Tools]
  T --> C[(Copy of your project)]
  C -->|after you approve| P[Your project]
  E --> DB[(SQLite)]
```

| File | Job |
|---|---|
| `src/server/engine.ts` | Missions, scheduling, review rounds |
| `src/server/providers.ts` | Model calls, retries, fallback, trimming |
| `src/server/tools.ts` | What agents can do |
| `src/server/project.ts` | Copies, diffs, apply |
| `src/web/` | The interface |

## Limits
- One user, on one computer.
- Agents in a team share one copy, so give parallel agents separate files.
- Projects up to 3000 files and 40 MB. Files over 1 MB are not copied.
- Small free tiers make large tasks slow, because the app waits and retries.

## Upgrading from the first version
Version 1.0 stores missions in `data/`. Tasks from the earlier `agentmap.db` are not imported.

## Inspiration
Inspired by [Agentic Crafting Table](https://github.com/pelzerim/agentic-crafting-table) by Immanuel Pelzer.
