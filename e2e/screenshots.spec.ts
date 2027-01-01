// Generates docs/screenshots/*.png (run with: npm run screenshots).
import { expect, test, type Page } from '@playwright/test';

test.skip(
  !process.env.SCREENSHOTS,
  'set SCREENSHOTS=1 to regenerate the documentation screenshots',
);
test.use({ viewport: { width: 1600, height: 1000 } });

const DIR = 'docs/screenshots/';
const shot = (page: Page, name: string) => page.screenshot({ path: DIR + name });

async function hunt(page: Page, example: string) {
  await page.getByTestId('examples').selectOption(example);
  await page.getByTestId('hunt').click();
  await expect(page.getByTestId('badge')).toBeVisible();
}

test('simple mode screenshots', async ({ page }) => {
  await page.goto('/');
  await shot(page, '00-simple-start.png');
  await page.getByTestId('learn-run').click();
  await page.getByTestId('nav-last').click();
  await expect(page.getByTestId('deadlock-explanation')).toBeVisible();
  await shot(page, '00-simple-deadlock.png');
  await page.getByTestId('learn-whatif').click();
  await page.getByTestId('nav-last').click();
  await expect(page.getByTestId('whatif-verified')).toContainText('Verified');
  await shot(page, '00-simple-whatif.png');
});

test('documentation screenshots', async ({ page }) => {
  test.setTimeout(180_000);
  await page.addInitScript(() => localStorage.setItem('bugreplay.mode', 'advanced'));
  await page.goto('/');
  await page.waitForTimeout(800);
  await shot(page, '01-splash.png');

  await page.getByTestId('splash-try').click();
  await expect(page.getByTestId('badge')).toContainText('DEADLOCK FOUND');
  await page.waitForTimeout(600);
  await shot(page, '02-deadlock-found.png');
  await page.waitForTimeout(4000);
  await shot(page, '03-multiverse.png');

  await page.getByTestId('jump-ponr').click();
  await page.waitForTimeout(1500);
  await shot(page, '04-round-table-point-of-no-return.png');

  await page.getByTestId('show-fix').click();
  await page.waitForTimeout(1500);
  await shot(page, '05-fix-diff.png');
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('diff')).toBeHidden();
  await page.getByTestId('verify-fix').click();
  await expect(page.getByTestId('verify-result')).toContainText('Verified');
  await page.waitForTimeout(400);
  await shot(page, '06-verified.png');
  await page.waitForTimeout(3500);

  await hunt(page, 'producer-consumer');
  await page.waitForTimeout(3000);
  await page.getByTestId('jump-ponr').click();
  await page.getByRole('button', { name: 'Previous step' }).click();
  await page.waitForTimeout(800);
  await shot(page, '07-survival-curve.png');

  await hunt(page, 'lost-update');
  await page.waitForTimeout(3000);
  await page.getByTestId('stage-resources').click();
  await page.getByTestId('jump-ponr').click();
  await page.waitForTimeout(800);
  await shot(page, '08-lost-update-race.png');

  await page.getByTestId('examples').selectOption('philosophers');
  await page.getByTestId('stress').click();
  await expect(page.getByTestId('stress-panel')).toContainText('1,000');
  await page.waitForTimeout(500);
  await shot(page, '09-stress.png');

  await hunt(page, 'philosophers5');
  await page.getByTestId('stage-multiverse').click();
  await page.waitForTimeout(6000);
  await shot(page, '10-multiverse-big.png');

  await page.getByRole('button', { name: 'Toggle theme' }).click();
  await page.getByTestId('presentation').click();
  await page.getByTestId('examples').selectOption('bank-transfer');
  await page.getByTestId('hunt').click();
  await expect(page.getByTestId('badge')).toBeVisible();
  await page.waitForTimeout(3500);
  await page.getByTestId('stage-resources').click();
  await page.getByTestId('jump-ponr').click();
  await page.waitForTimeout(1200);
  await shot(page, '11-light-presentation.png');
});
