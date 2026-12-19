import { prisma } from '@/lib/prisma';
import { ChangeActor, recordChanges } from '@/lib/services/change-log';

/**
 * How far a league is with its first setup. Kept in the league change log, not
 * in LeagueConfig: an admin page saves the settings it loaded earlier, which
 * would put old progress back. The newest entry of a section is its state.
 */

export const ONBOARDING_KIND = 'onboarding';

export const ONBOARDING_SECTIONS = [
  'basics',
  'venues',
  'game_format',
  'scoring',
  'seasons',
  'check_in_and_chat',
  'extras',
  'branding_and_screens',
] as const;
export type OnboardingSection = (typeof ONBOARDING_SECTIONS)[number];

/** What an owner can say about a section. "open" takes an earlier answer back. */
export const SECTION_ANSWERS = ['done', 'defaults', 'skipped', 'open'] as const;
export type SectionAnswer = (typeof SECTION_ANSWERS)[number];

/** The last answer for each section that has one. */
export async function readOnboarding(leagueId: number): Promise<Map<OnboardingSection, SectionAnswer>> {
  const rows = await prisma.mcpChangeLog.findMany({
    where: { league_id: leagueId, kind: ONBOARDING_KIND },
    select: { target: true, after_value: true },
    orderBy: { id: 'asc' },
  });
  return new Map(
    rows.map((row) => [row.target as OnboardingSection, JSON.parse(row.after_value ?? '"open"') as SectionAnswer])
  );
}

/** Records the answer for one section. The same answer again is not logged twice. */
export async function saveOnboarding(
  leagueId: number,
  section: OnboardingSection,
  answer: SectionAnswer,
  actor: ChangeActor
): Promise<void> {
  const before = (await readOnboarding(leagueId)).get(section) ?? 'open';
  if (before === answer) return;
  await prisma.$transaction((tx) =>
    recordChanges(tx, leagueId, actor, [{ kind: ONBOARDING_KIND, target: section, before, after: answer }])
  );
}
