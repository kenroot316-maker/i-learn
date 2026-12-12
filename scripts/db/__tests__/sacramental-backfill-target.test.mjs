import assert from 'node:assert/strict';
import test from 'node:test';

import {
  matchesExpectedBackfillTarget,
  parsePostgresBackfillTarget,
} from '../sacrament-backfill-target.mjs';

const directUrl = 'postgresql://backfill_user:example@ep-school-prod.example.neon.tech:5432/school_records?sslmode=require';
const expected = {
  host: 'ep-school-prod.example.neon.tech',
  database: 'school_records',
  port: '5432',
};

test('parses the direct Postgres host, database name and port', () => {
  assert.deepEqual(parsePostgresBackfillTarget(directUrl), expected);
});

test('normalizes an omitted PostgreSQL port to 5432', () => {
  assert.deepEqual(
    parsePostgresBackfillTarget('postgres://user:pass@db.example.test/school_records'),
    { host: 'db.example.test', database: 'school_records', port: '5432' },
  );
});

test('accepts an exact production target fingerprint', () => {
  assert.equal(matchesExpectedBackfillTarget(directUrl, expected), true);
});

test('refuses a hostname mismatch', () => {
  assert.equal(matchesExpectedBackfillTarget(directUrl, {
    ...expected, host: 'ep-staging.example.neon.tech',
  }), false);
});

test('refuses a database-name mismatch on the same hostname', () => {
  assert.equal(matchesExpectedBackfillTarget(directUrl, {
    ...expected, database: 'postgres',
  }), false);
});

test('refuses a port mismatch on the same hostname and database', () => {
  assert.equal(matchesExpectedBackfillTarget(directUrl, {
    ...expected, port: '6432',
  }), false);
});

test('refuses missing expected host, database or port values', () => {
  assert.equal(matchesExpectedBackfillTarget(directUrl, { ...expected, host: '' }), false);
  assert.equal(matchesExpectedBackfillTarget(directUrl, { ...expected, database: '' }), false);
  assert.equal(matchesExpectedBackfillTarget(directUrl, { ...expected, port: '' }), false);
});

test('rejects malformed, non-Postgres and database-less URLs', () => {
  assert.equal(parsePostgresBackfillTarget('not a url'), null);
  assert.equal(parsePostgresBackfillTarget('https://db.example.test/school_records'), null);
  assert.equal(parsePostgresBackfillTarget('postgresql://db.example.test'), null);
});
