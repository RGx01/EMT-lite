// The account number in the header is hidden until clicked. A whole sign-in, against made-up answers:
// nothing here reaches a supplier, and the key is not a key.
import { test, expect } from '@playwright/test';

const NUMBER = 'A-1234DEF5';          // made up, and not the stand-in (src/conceal.js)

const account = {
  accountType: 'DOMESTIC',
  billingOptions: { periodStartDay: 1, periodLength: 'MONTHLY', periodLengthMultiplier: 1 },
  properties: [{
    id: '1', gasMeterPoints: [],
    electricityMeterPoints: [{ mpan: '2600000000001', direction: 'IMPORT', agreements: [{
      validFrom: '2026-01-01T00:00:00+00:00', validTo: null,
      tariff: { productCode: 'VAR-22-11-01', tariffCode: 'E-1R-VAR-22-11-01-C', isExport: false, displayName: 'Flexible', standingCharge: 50, preVatStandingCharge: 50 },
    }] }],
  }],
};

function answer(query) {
  if (query.includes('obtainKrakenToken')) {
    const exp = Math.floor(Date.now() / 1000) + 3600;
    const token = `x.${Buffer.from(JSON.stringify({ exp })).toString('base64url')}.x`;
    return { obtainKrakenToken: { token, refreshToken: 'made-up', refreshExpiresIn: exp } };
  }
  if (query.includes('viewer')) return { viewer: { accounts: [{ number: NUMBER }] } };
  if (query.includes('billingTriggerConfiguration')) return { account: { billingTriggerConfiguration: null } };
  if (query.includes('measurements(')) return { account: { properties: [{ measurements: { edges: [], pageInfo: { hasNextPage: false, endCursor: null } } }] } };
  return { account };
}

test('the account number is not on the page until it is clicked, and goes again', async ({ page }) => {
  await page.route('https://api.oegb-kraken.energy/**', (route) => {
    const req = route.request();
    const body = req.method() === 'POST' ? { data: answer(req.postDataJSON().query) } : { results: [], next: null };
    return route.fulfill({ json: body, headers: { 'access-control-allow-origin': '*' } });
  });
  await page.goto('/');
  await page.locator('#key').fill('made-up');
  await page.getByRole('button', { name: 'Show my bills' }).click();

  const show = page.getByRole('button', { name: 'Show the Octopus account number' });
  await expect(show).toBeVisible();
  await expect(page.locator('.bill-card')).toBeVisible();
  expect(await page.content()).not.toContain(NUMBER);
  await show.click();
  await expect(page.locator('#who')).toHaveText(`Octopus ${NUMBER}`);
  await page.getByRole('button', { name: 'Hide the Octopus account number' }).click();
  expect(await page.content()).not.toContain(NUMBER);
});
