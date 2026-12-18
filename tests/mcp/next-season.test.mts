// The season that follows another: dates and names, without a database.
//
//   npx tsx --test tests/mcp/next-season.test.mts
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { nextCurrentSeason, nextSeason } from '../../lib/next-season';

const next = (name: string, startDate: string, endDate: string) => {
  const result = nextSeason({ name, startDate, endDate });
  return result.ok ? result.season : result.reason;
};

test('monthly seasons, across a year boundary and a leap day', () => {
  assert.deepEqual(next('November 2026', '2026-11-01', '2026-11-30'), {
    name: 'December 2026',
    startDate: '2026-12-01',
    endDate: '2026-12-31',
  });
  assert.deepEqual(next('December 2026', '2026-12-01', '2026-12-31'), {
    name: 'January 2027',
    startDate: '2027-01-01',
    endDate: '2027-01-31',
  });
  assert.deepEqual(next('Jan 2028', '2028-01-01', '2028-01-31'), {
    name: 'Feb 2028',
    startDate: '2028-02-01',
    endDate: '2028-02-29',
  });
  assert.equal(next('MAY 2026', '2026-05-01', '2026-05-31').name, 'JUNE 2026');
  assert.equal(next('dec. 2026', '2026-12-01', '2026-12-31').name, 'jan. 2027');
});

test('quarterly, half-year and yearly seasons', () => {
  assert.deepEqual(next('Q4 2026', '2026-10-01', '2026-12-31'), {
    name: 'Q1 2027',
    startDate: '2027-01-01',
    endDate: '2027-03-31',
  });
  assert.deepEqual(next('Q1 2027', '2027-01-01', '2027-03-31'), {
    name: 'Q2 2027',
    startDate: '2027-04-01',
    endDate: '2027-06-30',
  });
  assert.equal(next('Jan-Mar 2026', '2026-01-01', '2026-03-31').name, 'Apr-Jun 2026');
  assert.equal(next('Oct-Dec 2026', '2026-10-01', '2026-12-31').name, 'Jan-Mar 2027');
  assert.equal(next('H2 2026', '2026-07-01', '2026-12-31').name, 'H1 2027');
  assert.deepEqual(next('Season 2026', '2026-01-01', '2026-12-31'), {
    name: 'Season 2027',
    startDate: '2027-01-01',
    endDate: '2027-12-31',
  });
  assert.equal(next('Winter Dec 2026 - Feb 2027', '2026-12-01', '2027-02-28').name, 'Winter Mar 2027 - May 2027');
});

test('names and dates that cannot be continued say why', () => {
  assert.match(next('Spring 2026', '2026-08-31', '2026-12-18') as string, /first to the last day of a month/);
  assert.match(next('Summer League', '2026-06-01', '2026-08-31') as string, /no month, quarter or year/);
  // A year alone does not say which part of the year a 3-month season is
  assert.match(next('Spring 2026', '2026-03-01', '2026-05-31') as string, /no month, quarter or year/);
});

test('a season that ended long ago is continued up to the one running today', () => {
  const result = nextCurrentSeason({ name: 'August 2026', startDate: '2026-08-01', endDate: '2026-08-31' }, '2026-12-17');
  assert.deepEqual(result, { ok: true, season: { name: 'December 2026', startDate: '2026-12-01', endDate: '2026-12-31' } });
  const quarter = nextCurrentSeason({ name: 'Q2 2026', startDate: '2026-04-01', endDate: '2026-06-30' }, '2027-01-02');
  assert.deepEqual(quarter, { ok: true, season: { name: 'Q1 2027', startDate: '2027-01-01', endDate: '2027-03-31' } });
});
