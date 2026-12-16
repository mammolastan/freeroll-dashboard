import assert from 'node:assert/strict';
import { test } from 'node:test';
import { safeCallbackPath } from '../../lib/safe-callback';

test('after login, only paths on this site are followed', () => {
  for (const ok of ['/l/aces/stats', '/oauth/authorize/?a=1&b=%2F%2Fx#y', '/']) {
    assert.equal(safeCallbackPath(ok, '/home'), ok);
  }
  for (const bad of [
    null, '', 'https://evil.test', '//evil.test', '/\\evil.test', '/\t/evil.test',
    '/.//evil.test', '/x/..//evil.test', 'javascript:alert(1)', 'l/aces',
  ]) {
    assert.equal(safeCallbackPath(bad, '/home'), '/home', String(bad));
  }
});
