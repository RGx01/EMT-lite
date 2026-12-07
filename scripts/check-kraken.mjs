#!/usr/bin/env node
// Validate EMT-Lite's GraphQL documents, and the input fields it sends, against each supplier's live
// Kraken schema (scripts/kraken-check.js; suppliers in src/suppliers.js). Introspection needs no key.
// Writes the findings as JSON (--out file), each document named with its supplier, and exits 1 if
// any is invalid, so a pull request that sends a field a supplier does not have fails its check.
//
//   node scripts/check-kraken.mjs [--out findings.json]

import { writeFileSync } from 'node:fs';
import { getIntrospectionQuery, buildClientSchema } from 'graphql';
import { ALL_DOCUMENTS, SENT_INPUTS } from '../src/queries.js';
import { SUPPLIERS } from '../src/suppliers.js';
import { checkDocuments } from './kraken-check.js';

const outAt = process.argv.indexOf('--out');
const out = outAt > 0 ? process.argv[outAt + 1] : null;

const findings = [];
for (const s of Object.values(SUPPLIERS)) {
  const res = await fetch(`${s.api}/v1/graphql/`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'user-agent': 'EMT-Lite schema check' },
    body: JSON.stringify({ query: getIntrospectionQuery({ inputValueDeprecation: true }) }),
  });
  if (!res.ok) throw new Error(`${s.name}: introspection failed: HTTP ${res.status}`);
  const body = await res.json();
  if (!body.data) throw new Error(`${s.name}: introspection failed: ${JSON.stringify(body.errors || body).slice(0, 500)}`);
  for (const f of checkDocuments(buildClientSchema(body.data), ALL_DOCUMENTS, SENT_INPUTS)) {
    findings.push({ ...f, document: `${s.name}: ${f.document}` });
  }
}
if (out) writeFileSync(out, `${JSON.stringify(findings, null, 2)}\n`);
for (const f of findings) console.log(`${f.kind.padEnd(10)} ${f.document}: ${f.message}`);
const invalid = findings.filter((f) => f.kind === 'invalid').length;
const n = Object.keys(SUPPLIERS).length;
console.log(`${Object.keys(ALL_DOCUMENTS).length} documents and the sign-in's input fields, on ${n} suppliers: ${invalid} invalid, ${findings.length - invalid} deprecated.`);
process.exit(invalid ? 1 : 0);
