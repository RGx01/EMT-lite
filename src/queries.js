// Every GraphQL document EMT-Lite sends to Octopus's Kraken API, in one place, so that the weekly
// schema check (scripts/check-kraken.mjs) validates exactly what the page sends: a field Octopus
// deprecates or removes shows up there before the page breaks.

import { TZ } from './time.js';

/** The only mutation: the API key (or a refresh token) for a token. */
export const TOKEN_MUTATION =
  'mutation getToken($input: ObtainJSONWebTokenInput!) { obtainKrakenToken(input: $input) { token refreshToken refreshExpiresIn } }';

export const ACCOUNT_NUMBERS = 'query { viewer { accounts { number } } }';

const TARIFF_TYPES = ['StandardTariff', 'DayNightTariff', 'ThreeRateTariff', 'FourRateEvTariff', 'HalfHourlyTariff', 'PrepayTariff'];
// each kind of tariff's own rates, today's: one of the two sources of a half-hour's rate (prices.js)
const RATES = {
  StandardTariff: 'unitRate preVatUnitRate',
  PrepayTariff: 'unitRate preVatUnitRate',
  DayNightTariff: 'preVatDayRate preVatNightRate',
  ThreeRateTariff: 'preVatDayRate preVatNightRate preVatOffPeakRate',
  FourRateEvTariff: 'preVatDayRate preVatNightRate preVatEvDevicePeakRate preVatEvDeviceOffPeakRate',
  HalfHourlyTariff: 'unitRates { value preVatValue }',
};
const tariff = (t) => `... on ${t} { __typename productCode tariffCode isExport displayName standingCharge preVatStandingCharge ${RATES[t]} }`;

export const ACCOUNT_INFO =
      `query acc($n: String!) { account(accountNumber: $n) { accountType
        billingOptions { periodStartDay periodLength periodLengthMultiplier isFixed
          currentBillingPeriodStartDate currentBillingPeriodEndDate nextBillingDate }
        properties { id electricityMeterPoints { mpan direction
          agreements(includeInactive: true) { validFrom validTo tariff {
            ${TARIFF_TYPES.map(tariff).join(' ')}
          } } }
        gasMeterPoints { mprn agreements(includeInactive: true) { validFrom validTo } } } } }`;

export const BILLING_TRIGGER =
      `query t($n: String!) { account(accountNumber: $n) { billingTriggerConfiguration { isActive nextIssueDate
        operationFrequencies { operationType targetType frequency multiplier triggerAtStartDay triggerAtStartMonth } } } }`;

/** Half-hourly measurements with costs; `dir` CONSUMPTION (import) or GENERATION (export). */
export function measurementsQuery(dir) {
  return `query meas($n: String!, $mpan: String!, $start: DateTime!, $end: DateTime!, $first: Int!, $after: String) {
      account(accountNumber: $n) { properties {
        measurements(first: $first, after: $after, startAt: $start, endAt: $end, timezone: "${TZ}",
          utilityFilters: [{ electricityFilters: { readingFrequencyType: THIRTY_MIN_INTERVAL,
            marketSupplyPointId: $mpan, readingDirection: ${dir} } }]) {
          edges { node { value unit ... on IntervalMeasurementType { startAt endAt
            metaData { statistics { type label value costExclTax { estimatedAmount } } } } } }
          pageInfo { hasNextPage endCursor } } } } }`;
}

/** Half-hourly gas readings (the gas heatmap; no costs: gas is not billed here). `unit` says
 *  whether a reading is m³ or kWh. */
export const GAS_MEASUREMENTS = `query gas($n: String!, $mprn: String!, $start: DateTime!, $end: DateTime!, $first: Int!, $after: String) {
      account(accountNumber: $n) { properties {
        measurements(first: $first, after: $after, startAt: $start, endAt: $end, timezone: "${TZ}",
          utilityFilters: [{ gasFilters: { readingFrequencyType: THIRTY_MIN_INTERVAL, marketSupplyPointId: $mprn } }]) {
          edges { node { value unit ... on IntervalMeasurementType { startAt endAt } } }
          pageInfo { hasNextPage endCursor } } } } }`;

/** The account's transactions from a posted date, for its credits: the filter takes charge categories,
 *  not "credit", so every one is read and the credits kept (src/credits.js). Their notes are not asked for. */
export const CREDITS = `query credits($n: String!, $from: Date!, $after: String) { account(accountNumber: $n) {
      transactions(fromDate: $from, first: 100, after: $after) {
        pageInfo { hasNextPage endCursor }
        edges { node { __typename id postedDate createdAt title reasonCode isReversed billingDocumentIdentifier
          amounts { grossDetails { amountAsMinorUnits } } } } } } }`;

/** The statements issued from a date: the one a credit names says which bill it belongs to. */
export const STATEMENTS = `query statements($n: String!, $from: Date, $after: String) { account(accountNumber: $n) {
      bills(issuedFromDate: $from, first: 24, after: $after) {
        pageInfo { hasNextPage endCursor }
        edges { node { id billType fromDate toDate issuedDate
          ... on StatementType { consumptionStartDate consumptionEndDate } } } } } }`;

/** The Octopoints held now, and what they are worth. */
export const POINTS_BALANCE = `query points($n: String!) { loyaltyPointsBalance(input: { accountNumber: $n }) {
      loyaltyPoints totalMonetaryAmountDetails { amountAsMinorUnits } } }`;

/** The Octoplus events the account joined: the one question asked of Octopus's app API
 *  (src/suppliers.js `eventsApi`), not of Kraken, so it is checked against that schema. */
export const JOINED_EVENTS = `query events($n: String!) { savingSessions { account(accountNumber: $n) {
      joinedEvents { eventId eventType startAt endAt rewardGivenInPence rewardGivenInOctoPoints energyUsedInKwh } } } }`;

export const EVENTS_DOCUMENTS = { joinedEvents: JOINED_EVENTS };

/** Every document sent to Kraken, by name, for the schema check. */
/** The input fields EMT-Lite sends in a variable, which document validation never sees (the sign-in's
 *  `$input`): the Kraken check looks each one up itself (docs/suppliers-design.md §2.3). A field is
 *  null, or the reason its deprecation is accepted: email and password were deprecated before EMT-Lite
 *  used them, as the fallback for an EDF customer with no key; a removal still fails the check. */
export const SENT_INPUTS = {
  ObtainJSONWebTokenInput: {
    APIKey: null,
    refreshToken: null,
    email: 'the EDF fallback, deprecated already (docs/suppliers-design.md §2.3)',
    password: 'the EDF fallback, deprecated already (docs/suppliers-design.md §2.3)',
  },
};

export const ALL_DOCUMENTS = {
  obtainKrakenToken: TOKEN_MUTATION,
  accountNumbers: ACCOUNT_NUMBERS,
  accountInfo: ACCOUNT_INFO,
  billingTrigger: BILLING_TRIGGER,
  measurementsImport: measurementsQuery('CONSUMPTION'),
  measurementsExport: measurementsQuery('GENERATION'),
  measurementsGas: GAS_MEASUREMENTS,
  credits: CREDITS,
  statements: STATEMENTS,
  pointsBalance: POINTS_BALANCE,
};
