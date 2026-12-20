// Compares the badges players hold today with what the badge rules in
// lib/badges give, and prints every difference. It only reads the database.
//
//   npm run badges:compare
//
// The output names players, so don't put it in the repository.
import { PrismaClient } from '@prisma/client';
import { loadBadgeData } from '../../lib/badges/load';
import { planBadges, planMayors } from '../../lib/badges/plan';

const db = new PrismaClient();
// Every request goes through here, so nothing this script calls can write
const readOnly = db.$extends({
  query: {
    $allOperations({ operation, args, query }) {
      if (!operation.startsWith('find')) throw new Error(`This script only reads, but something called ${operation}`);
      return query(args);
    },
  },
}) as unknown as PrismaClient;

try {
  const badges = await readOnly.badge.findMany({ select: { badge_id: true, short_description: true, criteria: true } });
  const badgeName = new Map(badges.map((b) => [b.badge_id, `${b.short_description} [${b.criteria}]`]));
  const leagues = await readOnly.leagues.findMany({ orderBy: { id: 'asc' } });

  for (const league of leagues) {
    const data = await loadBadgeData(readOnly, league);
    const people = await readOnly.players_v2.findMany({
      where: { league_id: league.id },
      select: { uid: true, first_name: true, last_name: true, nickname: true },
    });
    const who = new Map(
      people.map((p) => [p.uid, p.nickname || `${p.first_name ?? ''} ${p.last_name ?? ''}`.trim() || p.uid])
    );
    const plan = planBadges(data);
    const mayor = planMayors(data.venueScores, data.held, data.today);

    const show = (title: string, lines: string[]) => {
      console.log(`\n${title}: ${lines.length}`);
      for (const line of lines.sort()) console.log(`  ${line}`);
    };
    const label = (badgeId: string, uid: string) => `${badgeName.get(badgeId) ?? badgeId}: ${who.get(uid)}`;
    console.log(`\n===== ${league.name} (${data.today}, badges ${data.badgesEnabled ? 'on' : 'OFF'}, ${data.held.length} awards)`);
    show('Would award', plan.award.map((a) => `${label(a.badgeId, a.playerUid)}, ${a.day}, "${a.description}"${a.until ? `, until ${a.until}` : ''}`));
    show('Would take off', plan.remove.map((r) => `${label(r.held.badgeId, r.held.playerUid)}, earned ${r.held.day}. ${r.reason}`));
    show('Would get an end date', plan.setEnd.map((e) => `${label(e.held.badgeId, e.held.playerUid)}, earned ${e.held.day}, until ${e.until}`));
    show('Stays, though the results do not earn it', plan.keptUnearned.map((b) => `${label(b.badgeId, b.playerUid)}, earned ${b.day}, "${b.description ?? ''}"`));
    show('Mayors this month who are missing', mayor.missing.map((m) => `${who.get(m.playerUid)}: ${m.description}`));
    show('Mayors this month the results do not give', mayor.unearned.map((b) => `${who.get(b.playerUid)}: ${b.description}`));
  }
} finally {
  await db.$disconnect();
}
