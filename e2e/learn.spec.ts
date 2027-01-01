import { expect, test } from '@playwright/test';

// The simple mode, end to end: the "definition of done" of the focused debugger.
test('simple mode: run, inspect events, navigate, deadlock explanation, reset', async ({
  page,
}) => {
  await page.goto('/');
  await expect(page.getByTestId('learn')).toBeVisible(); // simple mode is the default
  await page.getByTestId('scenario').selectOption('philosophers-deadlock');
  await expect(page.getByTestId('diagnosis')).toContainText('Run the simulation');

  await page.getByTestId('learn-run').click();
  const rows = page.getByTestId('event-row');
  await expect(rows).toHaveCount(8);
  await expect(rows.nth(1)).toContainText('Philosopher 0 acquires fork[0].');

  // selecting an event shows the state recorded right after it
  await rows.nth(2).click();
  await expect(page.getByTestId('event-counter')).toHaveText('Event 3 of 8');
  const threads = page.getByTestId('threads-table');
  await expect(threads.locator('tbody tr').nth(1)).toContainText('fork[1]');
  await expect(page.getByTestId('resources-table')).toContainText('Locked');
  // no explanation before the deadlock is detected
  await expect(page.getByTestId('deadlock-explanation')).toHaveCount(0);

  await page.getByTestId('nav-next').click();
  await expect(page.getByTestId('event-counter')).toHaveText('Event 4 of 8');
  await expect(threads.locator('tbody tr').nth(2)).toContainText('Running');
  await page.getByTestId('nav-next').click();
  await expect(page.getByTestId('state-panel')).toContainText('State after event 5');
  await expect(threads.locator('tbody tr').nth(0)).toContainText('Waiting');
  await page.getByTestId('nav-prev').click();
  await page.getByTestId('nav-prev').click();
  await expect(page.getByTestId('event-counter')).toHaveText('Event 3 of 8');

  await page.getByTestId('nav-last').click();
  await expect(page.getByTestId('event-counter')).toHaveText('Event 8 of 8');
  await expect(page.getByTestId('learn-outcome')).toContainText('Deadlock');
  const why = page.getByTestId('deadlock-explanation');
  await expect(why).toContainText(
    'Philosopher 0 holds fork[0] and waits for fork[1], held by Philosopher 1.',
  );
  await expect(why.getByTestId('wait-for-graph')).toBeVisible();
  await expect(threads).toContainText('Deadlocked');

  await page.getByTestId('learn-reset').click();
  await expect(rows).toHaveCount(0);
  await expect(page.getByTestId('diagnosis')).toContainText('Run the simulation');
  await page.getByTestId('learn-run').click();
  await page.getByTestId('nav-last').click();
  await expect(page.getByTestId('learn-outcome')).toContainText('Deadlock');
});

test('simple mode: no-deadlock scenario, What if?, switching modes', async ({ page }) => {
  await page.goto('/');
  await page.getByTestId('scenario').selectOption('philosophers-ordered');
  await page.getByTestId('learn-run').click();
  await page.getByTestId('nav-last').click();
  await expect(page.getByTestId('success')).toContainText('No deadlock.');

  // switching scenarios clears the old run
  await page.getByTestId('scenario').selectOption('circular-wait');
  await expect(page.getByTestId('event-row')).toHaveCount(0);

  await page.getByTestId('learn-whatif').click();
  await expect(page.getByTestId('whatif-card')).toContainText('Deadlock');
  await expect(page.getByTestId('whatif-card')).toContainText('Completed');
  await expect(page.getByTestId('whatif-verified')).toContainText('Verified');
  await page.getByTestId('show-original').click();
  await page.getByTestId('nav-last').click();
  await expect(page.getByTestId('learn-outcome')).toContainText('Deadlock');

  await page.getByTestId('mode-advanced').click();
  await expect(page.getByTestId('hunt')).toBeVisible();
  await page.getByRole('button', { name: /explore on your own/ }).click();
  await page.getByTestId('mode-learn').click();
  await expect(page.getByTestId('learn')).toBeVisible();
});
