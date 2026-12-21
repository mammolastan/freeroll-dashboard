// Compares the badges players hold today with what the badge rules in
// lib/badges give: what the next automatic check would do. Prints every difference, and only reads the database.
//
//   npm run badges:compare
//
// The output names players, so don't put it in the repository.
import { PrismaClient } from '@prisma/client';
import { loadBadgeData, todayIn } from '../../lib/badges/load';
import { parseLeagueConfig } from '../../lib/league-config';
import { planBadges } from '../../lib/badges/plan';

const db = new PrismaClient();
// Every request goes through here, so nothing this script calls can write
const readOnly = db.$extends({
  query: {
    async $allOperations({ model, operation, args, query }) {
      if (!operation.startsWith('find') && operation !== 'groupBy') throw new Error(`This script only reads, but something called ${operation}`);
      if (model === 'BadgeAutoAward') {
        // Before prisma/sql/2026-12-20-automatic-badges.sql was run
        return query(args).catch((error: { code?: string }) => {
          if (error.code === 'P2021') return [];
          throw error;
        });
      }
      return query(args);
    },
  },
}) as unknown as PrismaClient;

try {
  const badges = await readOnly.badge.findMany({ select: { badge_id: true, short_description: true, criteria: true } });
  const badgeName = new Map(badges.map((b) => [b.badge_id, `${b.short_description} [${b.criteria}]`]));
  const leagues = await readOnly.leagues.findMany({ orderBy: { id: 'asc' } });

  for (const league of leagues) {
    const config = parseLeagueConfig(league.league_settings, league.id);
    const data = await loadBadgeData(readOnly, league.id, todayIn(config.timezone));
    const people = await readOnly.players_v2.findMany({
      where: { league_id: league.id },
      select: { uid: true, first_name: true, last_name: true, nickname: true },
    });
    const who = new Map(
      people.map((p) => [p.uid, p.nickname || `${p.first_name ?? ''} ${p.last_name ?? ''}`.trim() || p.uid])
    );
    const plan = planBadges(data);

    const show = (title: string, lines: string[]) => {
      console.log(`\n${title}: ${lines.length}`);
      for (const line of lines.sort()) console.log(`  ${line}`);
    };
    const label = (badgeId: string, uid: string) => `${badgeName.get(badgeId) ?? badgeId}: ${who.get(uid)}`;
    console.log(`\n===== ${league.name} (${data.today}, badges ${config.badgesEnabled ? 'on' : 'OFF, so nothing happens'}, ${data.held.length} awards)`);
    show('Would award', plan.award.map((a) => `${label(a.badgeId, a.playerUid)}, ${a.day}, "${a.description}"${a.until ? `, until ${a.until}` : ''}`));
    show('Would take off', plan.remove.map((r) => `${label(r.held.badgeId, r.held.playerUid)}, earned ${r.held.day}. ${r.reason}`));
    show('Would get an end date', plan.setEnd.map((e) => `${label(e.held.badgeId, e.held.playerUid)}, earned ${e.held.day}, until ${e.until}`));
    show('Stays, though the results do not earn it', plan.keptUnearned.map((b) => `${label(b.badgeId, b.playerUid)}, earned ${b.day}, "${b.description ?? ''}"`));
  }
} finally {
  await db.$disconnect();
}
