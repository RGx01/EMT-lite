// In February the 13 months loaded no longer reach last January: opening last year loads it, rather than
// showing a year a month short. On the demo, so nothing is asked of a supplier.
import { test, expect } from '@playwright/test';

test('a year opened short of its first month loads it', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2027-02-05T12:00:00Z'));
  await page.goto('/');
  await page.click('#demo');
  await expect(page.locator('#status')).toContainText('Up to date', { timeout: 20000 });
  await page.getByRole('button', { name: 'Year', exact: true }).click();
  await page.getByLabel('Period', { exact: true }).selectOption('2026-01-01');
  await expect(page.locator('.day[data-day="2026-01-01"]')).toHaveCount(1, { timeout: 20000 });
  await expect(page.locator('.bill-card')).not.toContainText('not loaded');
  // asked for once, and no more than the month it lacked
  await expect(page.locator('#status')).toContainText('Up to date');
  await expect(page.getByLabel('Period', { exact: true }).locator('option')).toHaveCount(2);
});
