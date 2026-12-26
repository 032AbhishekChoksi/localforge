# LocalForge E2E Tests (Playwright)

Run against a running Compose stack on a disposable database:

```bash
npm install -D @playwright/test
npx playwright install chromium
RUN_MUTATING_E2E=1 npx playwright test -c tests/e2e/playwright.config.ts
```

The smoke test checks `/api/health` and `/login`. With `RUN_MUTATING_E2E=1`, it exercises bootstrap admin registration, Design Systems presets, template project creation, workspace tabs, and self-hosted Monaco asset serving.
