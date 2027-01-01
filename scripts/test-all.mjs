// `npm test`: unit tests (Vitest: engine, server, web) + Playwright e2e smoke test.
// If Playwright's Chromium is not installed the e2e part is skipped with a hint.
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';

const run = (cmd, args) => spawnSync(cmd, args, { stdio: 'inherit', shell: true }).status ?? 1;

console.log('\n▶ Unit tests (Vitest)\n');
const unit = run('npx', ['vitest', 'run']);
if (unit !== 0) process.exit(unit);

let browser = false;
try {
  const { chromium } = await import('@playwright/test');
  browser = existsSync(chromium.executablePath());
} catch {
  browser = false;
}
if (process.env.SKIP_E2E) {
  console.log('\n⚠ SKIP_E2E is set: skipping the e2e smoke test.\n');
  process.exit(0);
}
if (!browser) {
  console.log('\n⚠ Skipping the e2e smoke test: Playwright Chromium is not installed.');
  console.log(
    '  Install it once with:  npx playwright install chromium   then run:  npm run test:e2e\n',
  );
  process.exit(0);
}
console.log('\n▶ End-to-end smoke test (Playwright)\n');
process.exit(run('npx', ['playwright', 'test', 'e2e/smoke.spec.ts', 'e2e/learn.spec.ts']));
