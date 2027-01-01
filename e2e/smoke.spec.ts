import { expect, test } from '@playwright/test';

// These tests cover the Advanced mode (the simple mode is in learn.spec.ts).
test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('bugreplay.mode', 'advanced'));
});

test('philosophers: Hunt finds the deadlock, PoNR marker, template explanation', async ({
  page,
}) => {
  await page.goto('/');
  await expect(page.getByTestId('splash')).toBeVisible();
  await page.getByRole('button', { name: /explore on your own/ }).click();

  await page.getByTestId('examples').selectOption('philosophers');
  await page.getByTestId('hunt').click();

  await expect(page.getByTestId('badge')).toContainText('DEADLOCK FOUND');
  await expect(page.getByTestId('outcome')).toHaveText('deadlock');
  await expect(page.getByTestId('step-block')).toHaveCount(3);

  await page.getByTestId('jump-ponr').click();
  await expect(page.getByTestId('ponr-marker')).toBeVisible();
  await expect(page.getByTestId('step-counter')).toHaveText('step 3/3');
  await expect(page.getByTestId('survival-value').filter({ hasText: '0% survive' })).toBeVisible();

  // no API key in e2e: the deterministic fallback explanation is shown and labelled
  await page.getByTestId('tab-explain').click();
  await expect(page.getByTestId('explain-mode')).toContainText('Template');
  await expect(page.getByTestId('explain-summary')).toContainText('deadlocks');
  await expect(page.getByTestId('explain')).toContainText('circular wait');
});

test('Show diff closes cleanly and verification preserves the original trace', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto('/');
  await page.getByTestId('splash-try').click();
  await expect(page.getByTestId('outcome')).toHaveText('deadlock');
  await page.getByTestId('jump-ponr').click();
  await page.getByTestId('tab-explain').click();
  const diff = page.getByTestId('diff');
  for (const close of ['Escape', 'Close', 'Verify fix']) {
    await page.getByTestId('show-fix').click();
    await expect(diff.locator('.monaco-diff-editor')).toBeVisible();
    if (close === 'Escape') await page.keyboard.press('Escape');
    else await diff.getByRole('button', { name: close, exact: true }).click();
    await expect(diff).toHaveCount(0);
    if (close === 'Escape') await page.getByTestId('verify-fix').click();
    if (close !== 'Close') {
      await expect(page.getByTestId('verify-result')).toContainText('72 reachable states');
    }
  }
  await expect(page.getByTestId('outcome')).toHaveText('deadlock');
  await expect(page.getByTestId('step-counter')).toHaveText('step 3/3');
  expect(errors).toEqual([]);
});

test('verify fix proves the reference fix and Run/Stress work', async ({ page }) => {
  await page.goto('/');
  await page.getByTestId('splash-try').click();
  await expect(page.getByTestId('badge')).toContainText('DEADLOCK FOUND');
  await page.getByTestId('tab-explain').click();
  await page.getByTestId('verify-fix').click();
  await expect(page.getByTestId('verify-result')).toContainText('Verified');

  await page.getByTestId('run').click();
  await expect(page.getByTestId('outcome')).toBeVisible();
  await page.getByTestId('stress').click();
  await expect(page.getByTestId('stress-panel')).toContainText('1,000');
});

test('Share and history restore MAX_LOOP, edits discard stale results', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('/');
  await page.getByRole('button', { name: /explore on your own/ }).click();
  const bound = page.getByRole('spinbutton');
  await bound.fill('2');
  await page.getByTestId('run').click();
  await expect(page.getByTestId('outcome')).toBeVisible();
  const outcome = await page.getByTestId('outcome').innerText();
  await page.getByRole('button', { name: 'Share', exact: true }).click();
  expect(page.url()).toContain('loop=2');
  await bound.fill('9');
  await expect(page.getByTestId('outcome')).toHaveCount(0);
  await page.getByTestId('tab-history').click();
  await page.getByTestId('history').getByRole('button').first().click();
  await expect(bound).toHaveValue('2');
  await expect(page.getByTestId('outcome')).toHaveText(outcome);
  await page.reload();
  await expect(bound).toHaveValue('2');
  await expect(page.getByTestId('outcome')).toHaveText(outcome);
  await page.locator('.monaco-editor').first().click();
  await page.keyboard.press('Control+End');
  await page.keyboard.type(' ');
  await expect(page.getByTestId('outcome')).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('compile errors are shown with a line number', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: /explore on your own/ }).click();
  await page.locator('.monaco-editor').first().click();
  await page.keyboard.press('Control+End');
  await page.keyboard.type('\nthread Broken { x = ; }');
  await expect(page.getByTestId('compile-status')).toContainText('line 17');
  await expect(page.getByTestId('hunt')).toBeDisabled();
});
