import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

/**
 * The blog's posts, one Markdown file each in content/blog (see its README).
 *
 * Only the build reads them: content/ is not copied to the server. So every page
 * that calls this must be fully static.
 */

export interface Post {
  slug: string;
  title: string;
  /** The day the feature went live, YYYY-MM-DD. */
  released: string;
  /** Who it is for, such as "League owners". */
  audience: string;
  summary: string;
  image: string | null;
  isDraft: boolean;
  /** Markdown */
  body: string;
}

const POSTS_DIR = path.join(process.cwd(), 'content/blog');

/** Throws on a mistake, so it stops the build instead of showing on the site. */
export function parsePost(slug: string, file: string): Post {
  const fail = (problem: string) => new Error(`content/blog/${slug}.md: ${problem}`);
  const parts = file.replace(/\r\n/g, '\n').match(/^---\n([\s\S]*?)\n---\n([\s\S]*)$/);
  if (!parts) throw fail('it must start with its details between two --- lines');

  const details = new Map<string, string>();
  for (const line of parts[1].split('\n').filter((text) => text.trim())) {
    const [, key, value] = line.match(/^(\w+):\s*(.*)$/) ?? [];
    if (!key) throw fail(`cannot read the line "${line}"`);
    details.set(key, value.trim());
  }
  const need = (key: string) => {
    const value = details.get(key);
    if (!value) throw fail(`"${key}" is missing`);
    return value;
  };

  const released = need('released');
  const day = new Date(`${released}T12:00:00Z`);
  if (Number.isNaN(day.getTime()) || day.toISOString().slice(0, 10) !== released) {
    throw fail('"released" must be a date like 2026-12-20');
  }
  const draft = details.get('draft') ?? 'false';
  if (draft !== 'true' && draft !== 'false') throw fail('"draft" must be true or false');

  return {
    slug,
    title: need('title'),
    released,
    audience: need('for'),
    summary: need('summary'),
    image: details.get('image') || null,
    isDraft: draft === 'true',
    body: parts[2].trim(),
  };
}

/** Newest first. Drafts only show while developing. */
export function getPosts({ withDrafts = process.env.NODE_ENV === 'development' } = {}): Post[] {
  if (!existsSync(POSTS_DIR)) return [];
  return readdirSync(POSTS_DIR)
    .filter((name) => name.endsWith('.md') && name !== 'README.md')
    .map((name) => parsePost(name.slice(0, -'.md'.length), readFileSync(path.join(POSTS_DIR, name), 'utf8')))
    .filter((post) => withDrafts || !post.isDraft)
    .sort((a, b) => b.released.localeCompare(a.released) || a.title.localeCompare(b.title));
}

/** "Released December 2026 · For league owners" */
export function postLine({ released, audience }: Post) {
  const month = new Date(`${released}T12:00:00Z`).toLocaleDateString('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' });
  // "TDs and players" keeps its capitals
  const who = /^[A-Z][a-z]/.test(audience) ? audience[0].toLowerCase() + audience.slice(1) : audience;
  return `Released ${month} · For ${who}`;
}
