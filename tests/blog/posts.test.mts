import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { test } from 'node:test';
import { getPosts, parsePost, postLine } from '../../lib/blog/posts';

const file = (changes: Record<string, string | null> = {}) => {
  const details = { title: 'A post', released: '2026-06-28', for: 'TDs and players', summary: 'Short.', ...changes };
  return `---\n${Object.entries(details).filter(([, v]) => v !== null).map(([k, v]) => `${k}: ${v}`).join('\n')}\n---\n\nHello: there\n\n---\n\nEnd\n`;
};

test('reads the details and leaves the text alone', () => {
  const post = parsePost('a-post', file({ title: 'Timer: one for everyone' }));
  assert.equal(post.title, 'Timer: one for everyone');
  assert.equal(post.body, 'Hello: there\n\n---\n\nEnd');
  assert.equal(post.isDraft, false);
  assert.equal(post.image, null);
});

test('names the post and the problem when a detail is wrong', () => {
  assert.throws(() => parsePost('a-post', file({ summary: null })), /a-post\.md: "summary" is missing/);
  assert.throws(() => parsePost('a-post', file({ released: '2026-06-31' })), /"released" must be a date/);
  assert.throws(() => parsePost('a-post', file({ released: 'June 2026' })), /"released" must be a date/);
  assert.throws(() => parsePost('a-post', file({ draft: 'yes' })), /"draft" must be true or false/);
  assert.throws(() => parsePost('a-post', 'No details'), /between two --- lines/);
});

test('says when it was released and for whom', () => {
  assert.equal(postLine(parsePost('a', file())), 'Released June 2026 · For TDs and players');
  assert.equal(postLine(parsePost('a', file({ for: 'League owners', released: '2026-12-01' }))), 'Released December 2026 · For league owners');
});

test('drafts are only listed when asked for, newest first', () => {
  const all = getPosts({ withDrafts: true });
  assert.deepEqual(getPosts({ withDrafts: false }), all.filter((post) => !post.isDraft));
  assert.deepEqual(getPosts(), getPosts({ withDrafts: false }), 'drafts must be off by default outside development');
  const days = all.map((post) => post.released);
  assert.deepEqual(days, [...days].sort().reverse());
});

test('every post has a clean address, and its pictures exist and are described', () => {
  for (const post of getPosts({ withDrafts: true })) {
    assert.match(post.slug, /^[a-z0-9]+(-[a-z0-9]+)*$/);
    const pictures = [...post.body.matchAll(/!\[([^\]]*)\]\(([^)]*)\)/g)];
    for (const [, alt, src] of pictures) {
      assert.ok(alt, `${post.slug}: ${src} has no description`);
      assert.match(src, /^\/images\/blog\//, `${post.slug}: ${src}`);
    }
    for (const src of [post.image, ...pictures.map((p) => p[2])]) {
      if (src) assert.ok(existsSync(`public${src}`), `${post.slug}: ${src} is not in public/`);
    }
  }
});
