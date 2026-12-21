/**
 * Makes cached pages with this tag read fresh data. Use this, not revalidateTag.
 *
 * Next 15.5.7 remembers only the first time a tag is refreshed after the server
 * starts (file-system-cache.js skips a tag it already has), so every later refresh
 * did nothing and the pages kept their old data. Setting the time here ourselves
 * makes each refresh count. tests/mcp/player-merge.test.mts covers it: once Next
 * does this itself, this can be plain revalidateTag again.
 */
export async function refreshTag(tag: string): Promise<void> {
  const { revalidateTag } = await import("next/cache");
  revalidateTag(tag);
  await refreshTagInBackground(tag);
}

/**
 * The same for work that no request is waiting for, such as a daily check, where
 * revalidateTag throws. This time is what Next compares cached pages with.
 */
export async function refreshTagInBackground(tag: string): Promise<void> {
  const { tagsManifest } = await import("next/dist/server/lib/incremental-cache/tags-manifest.external.js");
  tagsManifest.set(tag, Date.now());
}
