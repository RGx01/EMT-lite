// A whole sign-in, against made-up answers: the account number in the header is hidden until clicked, and
// a credit shows its event's hour, asked of Octopus's app API with the token and never the key.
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
  if (query.includes('transactions(')) return { account: { transactions: { pageInfo: { hasNextPage: false }, edges: [{ node: {
    __typename: 'Credit', id: '1', postedDate: new Date().toISOString().slice(0, 10), createdAt: new Date().toISOString(), title: 'Weekend Happy Hour',
    reasonCode: 'WEEKEND_HAPPY_HOUR', isReversed: false, billingDocumentIdentifier: null, amounts: { grossDetails: { amountAsMinorUnits: 60 } } } }] } } };
  if (query.includes('bills(')) return { account: { bills: { pageInfo: { hasNextPage: false }, edges: [] } } };
  if (query.includes('loyaltyPointsBalance')) return { loyaltyPointsBalance: { loyaltyPoints: 800, totalMonetaryAmountDetails: { amountAsMinorUnits: 100 } } };
  return { account };
}

const started = new Date(Date.now() - 5 * 86400000);
const joined = { savingSessions: { account: { joinedEvents: [{ eventId: 1, eventType: 'WEEKEND_HAPPY_HOUR', startAt: started.toISOString(),
  endAt: new Date(started.getTime() + 3600000).toISOString(), rewardGivenInPence: 60, rewardGivenInOctoPoints: null, energyUsedInKwh: 12 }] } } };

test('the account number is not on the page until it is clicked, and goes again', async ({ page }) => {
  await page.route('https://api.oegb-kraken.energy/**', (route) => {
    const req = route.request();
    const body = req.method() === 'POST' ? { data: answer(req.postDataJSON().query) } : { results: [], next: null };
    return route.fulfill({ json: body, headers: { 'access-control-allow-origin': '*' } });
  });
  const toApp = [];
  await page.route('https://api.backend.octopus.energy/**', (route) => {
    const req = route.request();
    if (req.method() === 'POST') toApp.push({ body: req.postData(), auth: req.headers().authorization });
    return route.fulfill({ json: { data: joined }, headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'authorization, content-type' } });
  });
  await page.goto('/');
  await page.locator('#key').fill('made-up-key');
  await page.getByRole('button', { name: 'Show my bills' }).click();

  const show = page.getByRole('button', { name: 'Show the Octopus account number' });
  await expect(show).toBeVisible();
  await expect(page.locator('.bill-card')).toBeVisible();
  expect(await page.content()).not.toContain(NUMBER);
  await show.click();
  await expect(page.locator('#who')).toHaveText(`Octopus ${NUMBER}`);
  await page.getByRole('button', { name: 'Hide the Octopus account number' }).click();
  expect(await page.content()).not.toContain(NUMBER);

  // served with the production CSP, so this also shows it lets the app API through
  const row = page.locator('.bill-rows tr', { hasText: 'Weekend Happy Hour' });
  await expect(row).toContainText('12.0 kWh');
  expect(toApp).toHaveLength(1);
  expect(toApp[0].auth).toMatch(/^x\./);
  expect(JSON.stringify(toApp)).not.toContain('made-up-key');
});
