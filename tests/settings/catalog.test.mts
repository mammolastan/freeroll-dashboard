import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { leagueConfigSchema, SETTINGS_CATALOG } from '../../types/settings-catalog';
import { DEFAULT_LEAGUE_CONFIG } from '../../types/league-config';
import { DEFAULT_LEAGUE_CONFIG as SERVER_DEFAULTS } from '../../types/league-config-defaults.mjs';
import { findProblems, leagueConfigKeys } from './check-catalog.mjs';

test('every league setting is described', () => {
  assert.deepEqual(findProblems(), []);
});

test('a new setting without a description is caught, at any depth and when optional', () => {
  const source = readFileSync('types/league-config.ts', 'utf8');
  for (const [after, added, key] of [
    ['export interface LeagueConfig {', 'brandNew: boolean;', 'brandNew'],
    ['export interface LeagueConfig {', 'brandNew?: { inner?: string[] };', 'brandNew.inner'],
    ['export interface HomepageTilesConfig {', 'brandNew?: boolean;', 'homepageTiles.brandNew'],
  ]) {
    const changed = source.replace(after, `${after}\n  ${added}`);
    assert.notEqual(changed, source);
    assert.deepEqual(findProblems(leagueConfigKeys(changed)), [
      `LeagueConfig.${key} is not in types/settings-catalog.ts`,
    ]);
  }
});

test('a description of a setting that was removed is caught', () => {
  const keys = leagueConfigKeys().filter((key) => key !== 'smsEnabled');
  assert.deepEqual(findProblems(keys), ['"smsEnabled" is in the catalog but not in LeagueConfig']);
});

test('no setting is left that does nothing', () => {
  const noEffect = SETTINGS_CATALOG.filter(({ meaning }) => meaning.status === 'no_effect');
  assert.deepEqual(noEffect, []);
});

test('every setting has its own description', () => {
  const firstKey = new Map<unknown, string>();
  for (const { key, meaning } of SETTINGS_CATALOG) {
    assert.equal(firstKey.get(meaning), undefined, `${key} has the description of ${firstKey.get(meaning)}`);
    firstKey.set(meaning, key);
  }
  const labelOf = (key: string) => {
    const meaning = SETTINGS_CATALOG.find((entry) => entry.key === key)?.meaning;
    return meaning?.status === 'working' && meaning.label;
  };
  assert.equal(labelOf('pwa.themeColor'), 'Theme Color');
  assert.equal(labelOf('pwa.backgroundColor'), 'Background Color');
});

test('the copy of the defaults that server.mts uses is in sync', () => {
  const { branding, ...defaults } = DEFAULT_LEAGUE_CONFIG;
  assert.ok(branding); // the pages use it, server.mts does not
  assert.deepEqual(SERVER_DEFAULTS, defaults);
});

test('the schema can check values', () => {
  const schema = leagueConfigSchema.partial();
  assert.ok(schema.safeParse({ ...DEFAULT_LEAGUE_CONFIG, leagueName: 'Test' }).success);
  for (const wrong of [
    { timezone: 'Mars/Base' },
    { branding: { themeId: 'plaid' } },
    { gameDefaults: { ...DEFAULT_LEAGUE_CONFIG.gameDefaults, defaultStartPoints: 1001 } },
    { scoringSystem: { defaultPoints: 0, rules: [] } },
    { scoringSystem: { defaultPoints: 0, rules: [{ placement: 1, points: 5 }, { placement: 1, points: 3 }] } },
  ]) {
    assert.equal(schema.safeParse(wrong).success, false, JSON.stringify(wrong));
  }
});
