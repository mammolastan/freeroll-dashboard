/**
 * Next runs this once when the server starts, also under server.mts. It starts
 * the weekly cleanup check, the result emails and the daily badge check, which need the app's own code (server.mts can't
 * import that). A problem here must never keep the site from starting.
 */
export async function register() {
  // The import has to be inside this check: Next also builds this file for the edge
  if (process.env.NEXT_RUNTIME === 'nodejs' && process.env.NEXT_PHASE !== 'phase-production-build') {
    try {
      const { startWeeklyCleanups } = await import('@/lib/services/cleanup-digest');
      startWeeklyCleanups();
    } catch (error) {
      console.error('[cleanup] The weekly check did not start:', error);
    }
    try {
      const { startResultEmails } = await import('@/lib/services/result-emails');
      startResultEmails();
    } catch (error) {
      console.error('[result-email] The result emails did not start:', error);
    }
    try {
      const { startDailyBadgeChecks } = await import('@/lib/services/badge-checks');
      startDailyBadgeChecks();
    } catch (error) {
      console.error('[badges] The daily check did not start:', error);
    }
  }
}
