import { FINDING_TEXT, splitDismissed, StoredFinding } from '@/lib/cleanup-findings';
import { getLeagueConfig } from '@/lib/league-config';
import { getMcpLeague } from '@/lib/mcp/config';
import { checkPage } from '@/lib/mcp/hygiene';
import { latestCleanup } from '@/lib/services/cleanup-digest';
import { dismissFindings, loadDismissals, restoreFindings } from '@/lib/services/cleanup-dismissals';
import { ServiceError } from '@/lib/services/errors';
import { ADMIN_PAGES } from '@/types/settings-catalog';

/** The cleanup box on the admin dashboard. The caller has checked who is asking. */

/** No admin page can merge players, so what to do depends on who is looking. */
function aboutDuplicates(isOwner: boolean, hasAssistant: boolean) {
  const players = { name: 'Players', path: checkPage('duplicate_players') };
  if (!hasAssistant) {
    return {
      whatToDo:
        "Your league can't merge players yet. If two of them are different people, you can make their names easier to tell apart on the Players page.",
      page: players,
    };
  }
  if (!isOwner) {
    return { whatToDo: 'Only a league owner can merge players, by asking the AI Assistant.', page: players };
  }
  return {
    whatToDo:
      'Players can only be merged by chatting with your AI Assistant. Connect it if you haven\'t yet, then ask it: "Show me the players who may be the same person." It shows you each pair side by side and merges only the ones you say yes to. You can undo a merge for 30 days.',
    page: { name: 'AI Assistant', href: '/oauth/connections/' },
  };
}

/** A finding as the dashboard shows it. */
function show({ check, severity, count, examples, items }: StoredFinding) {
  return {
    check,
    severity,
    count,
    text: FINDING_TEXT[check].says(count),
    whatToDo: FINDING_TEXT[check].whatToDo,
    examples,
    /** To dismiss or restore each example. Null: stored before findings could be dismissed. */
    keys: items ? items.filter((item) => item.line !== undefined).slice(0, examples.length).map((item) => item.key) : null,
    more: Math.max(0, examples.length && count - examples.length),
    page: { name: ADMIN_PAGES[checkPage(check)], path: checkPage(check) },
  };
}

export async function getCleanupDashboard(leagueId: number, isOwner: boolean) {
  const [latest, dismissals, { timezone }, assistantLeague] = await Promise.all([
    latestCleanup(leagueId),
    loadDismissals(leagueId),
    getLeagueConfig(leagueId),
    getMcpLeague({ id: leagueId }),
  ]);
  // Without a check that was removed from the code since
  const findings = (latest?.findings ?? []).filter(({ check }) => check in FINDING_TEXT);
  const { open, dismissed } = splitDismissed(findings, dismissals);
  return {
    timezone,
    checkedAt: latest?.checkedAt ?? null,
    canDismiss: isOwner && dismissals !== null,
    findings: open.map((finding) => ({
      ...show(finding),
      ...(finding.check === 'duplicate_players' && aboutDuplicates(isOwner, assistantLeague !== null)),
    })),
    dismissed: dismissed.map(show),
  };
}

export interface DismissalRequest {
  check: string;
  /** One item. Left out: the whole line. */
  key?: string;
  /** Of the check the owner is looking at, so a newer one is never dismissed unseen. */
  checkedAt: string;
}

export async function changeDismissal(
  action: 'dismiss' | 'restore',
  leagueId: number,
  ownerUid: string,
  { check, key, checkedAt }: DismissalRequest
) {
  const latest = await latestCleanup(leagueId);
  if (!latest || latest.checkedAt.toISOString() !== checkedAt) {
    throw new ServiceError('The league was checked again since you opened this page. Reload it to see the new list.', 409);
  }
  const items = latest.findings.find((finding) => finding.check === check)?.items ?? [];
  const chosen = key === undefined ? items : items.filter((item) => item.key === key);
  if (chosen.length === 0) throw new ServiceError('This is no longer in the list. Reload the page.', 404);

  if (action === 'dismiss') await dismissFindings(leagueId, ownerUid, check, chosen.map((item) => item.key));
  else await restoreFindings(leagueId, check, key);
}
