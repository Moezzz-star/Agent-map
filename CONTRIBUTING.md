# Contributing

```bash
npm install
npm start        # server on :3000
npm run dev      # in a second terminal: interface with live reload
npm run typecheck && npm test
```

Tests use a scripted fake model (`test/fake-model.ts`), so no API key is needed.

- **Add a tool:** add an entry to `tools` in `src/server/tools.ts`. Treat every argument as hostile.
- **Add a provider:** add a row to the table in `src/server/config.ts`. It must speak the OpenAI chat format with tool calls.
- Changes to file access, commands or web access need a test.
