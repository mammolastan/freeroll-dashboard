import { z } from 'zod';
import { ChangeContext, ChangeRefusedError, registerChangeKind } from '@/lib/mcp/changes';
import {
  assistantActor,
  ChangeInputError,
  ownerDoesItInAdminPages,
  quoted,
  refusedIfRulesSayNo,
  RISK_TEXT,
  waitForOwner,
} from '@/lib/mcp/setup-changes';
import { prisma } from '@/lib/prisma';
import {
  createVenue,
  findLeagueVenue,
  isVenueNameTaken,
  updateVenue,
  venueSnapshot,
  VenueSnapshot,
} from '@/lib/services/venues';

/**
 * Venues through the assistant. Adding a venue, renaming it, setting its address
 * and map location, and making an inactive venue active again are medium risk:
 * a pending change for the owner to confirm. Making a venue inactive or deleting
 * it are high risk (design doc): steps for the owner on the Venues page.
 *
 * Addresses can be private, so an address already saved is never shown; only
 * the one the owner gives in the chat is.
 */

export const VENUE_CHANGE_KIND = 'venue';

export const venueChangeInput = z.object({
  action: z
    .enum(['create', 'edit', 'delete'])
    .describe('create a new venue, edit one (including making it active or inactive), or delete one.'),
  venueId: z.int().positive().optional().describe('For edit and delete: the id from list_venues.'),
  name: z.string().trim().min(1).max(255).optional().describe('The venue name. Required for create.'),
  address: z.string().trim().max(300).optional().describe('Street address, as the owner gives it. An empty text removes it.'),
  latitude: z.number().min(-90).max(90).nullable().optional().describe('Map location; give with longitude. null removes it.'),
  longitude: z.number().min(-180).max(180).nullable().optional().describe('Map location; give with latitude. null removes it.'),
  active: z.boolean().optional().describe('Whether the venue can be picked for new games.'),
});
export type VenueChangeInput = z.infer<typeof venueChangeInput>;

interface Fields {
  name?: string;
  address?: string | null;
  latitude?: number | null;
  longitude?: number | null;
  isActive?: boolean;
}
type Payload = { action: 'create' | 'edit'; venueId?: number; fields: Fields };

const LOCATION_USE = 'The map location gives the TV screen its weather.';

function fieldsOf(input: VenueChangeInput): Fields {
  if ((input.latitude === undefined) !== (input.longitude === undefined)) {
    throw new ChangeInputError('Not proposed. Give latitude and longitude together, or neither.');
  }
  if ((input.latitude === null) !== (input.longitude === null)) {
    throw new ChangeInputError('Not proposed. To remove the map location, set both latitude and longitude to null.');
  }
  return {
    ...(input.name !== undefined && { name: input.name }),
    ...(input.address !== undefined && { address: input.address || null }),
    ...(input.latitude !== undefined && { latitude: input.latitude, longitude: input.longitude }),
    ...(input.active !== undefined && { isActive: input.active }),
  };
}

const locationText = (lat: number | null | undefined, lng: number | null | undefined) =>
  lat == null || lng == null ? 'none' : `${lat}, ${lng}`;

const NAME_TAKEN =
  'Another venue on Open Bar League already has that name (names are shared by all leagues). Choose a different name, for example with the neighborhood or city.';

async function readVenue(leagueId: number, venueId: number | undefined) {
  if (venueId === undefined) throw new ChangeInputError('Not proposed. Give the venueId from list_venues.');
  const venue = await findLeagueVenue(leagueId, venueId);
  if (!venue) throw new ChangeInputError('Not proposed. This league has no venue with that id. Call list_venues.');
  return venue;
}

export async function proposeVenueChange(context: ChangeContext, input: VenueChangeInput) {
  const { league } = context;

  if (input.action === 'delete') {
    const venue = await readVenue(league.id, input.venueId);
    const games = await prisma.games.count({ where: { venue_id: venue.id } });
    const drafts = await prisma.tournamentDraft.count({ where: { venue_id: venue.id } });
    if (games + drafts > 0) {
      return ownerDoesItInAdminPages(league, 'venues', {
        why: `"${venue.name}" cannot be deleted because ${games} game(s) and ${drafts} tournament(s) use it. It can be made inactive instead, which is done on the admin page.`,
        expectedEffect: 'An inactive venue keeps its games and stats but can no longer be picked for new games.',
        steps: [`Find "${venue.name}" in the list and click its "Mark inactive" switch on the right.`],
      });
    }
    return ownerDoesItInAdminPages(league, 'venues', {
      why: 'Deleting is high risk, so the owner does it on the admin page.',
      expectedEffect: `"${venue.name}" disappears from the league. No game uses it. It cannot be undone.`,
      steps: [`Find "${venue.name}" in the list, click "Delete venue" (the bin), then "Confirm delete".`],
    });
  }

  const fields = fieldsOf(input);

  if (input.action === 'create') {
    if (input.venueId !== undefined) throw new ChangeInputError('Not proposed. Leave out venueId to create a venue.');
    if (!fields.name) throw new ChangeInputError('Not proposed. A new venue needs a name.');
    if (await isVenueNameTaken(fields.name)) throw new ChangeInputError(`Not proposed. ${NAME_TAKEN}`);
    const active = fields.isActive ?? true;
    const payload: Payload = { action: 'create', fields: { ...fields, isActive: active } };
    const after = {
      name: fields.name,
      address: fields.address ?? null,
      location: locationText(fields.latitude, fields.longitude),
      active,
    };
    return waitForOwner(context, VENUE_CHANGE_KIND, payload, 'medium', {
      summary: [
        `Add the venue "${fields.name}" to ${league.name}${active ? '' : ', inactive'}.`,
        fields.address ? `Address: ${fields.address}.` : 'No address.',
        `Map location: ${after.location}.`,
        active ? 'It can be picked for new games right away.' : 'It cannot be picked for new games until it is made active.',
        fields.latitude == null ? `Without a map location the TV screen shows no weather for it.` : LOCATION_USE,
        RISK_TEXT.medium,
      ].join(' '),
      before: null,
      after,
      affects: 'The venue lists, the new-game form and the Venues page. No past game changes.',
      risk: 'medium',
    });
  }

  // edit
  const venue = await readVenue(league.id, input.venueId);
  const now = venueSnapshot(venue);
  if (Object.keys(fields).length === 0) {
    throw new ChangeInputError('Not proposed. Say what to change: name, address, latitude and longitude, or active.');
  }

  if (fields.isActive === false && now.active) {
    return ownerDoesItInAdminPages(league, 'venues', {
      why: 'Making a venue inactive is high risk, so the owner does it on the admin page.',
      expectedEffect: `"${now.name}" can no longer be picked for new games. Its past games and stats stay.`,
      steps: [`Find "${now.name}" in the list and click its "Mark inactive" switch on the right.`],
    });
  }

  // Only what differs is stored, so apply sends nothing else
  const changing: Fields = {};
  const changes: { label: string; before: string; after: string }[] = [];
  if (fields.name !== undefined && fields.name !== now.name) {
    changing.name = fields.name;
    if (await isVenueNameTaken(fields.name, venue.id)) throw new ChangeInputError(`Not proposed. ${NAME_TAKEN}`);
    changes.push({ label: 'Name', before: quoted(now.name), after: quoted(fields.name) });
  }
  if (fields.address !== undefined && fields.address !== now.address) {
    changing.address = fields.address;
    changes.push({
      label: 'Address',
      before: now.address ? 'the saved address (not shown here)' : '(none)',
      after: quoted(fields.address),
    });
  }
  if (fields.latitude !== undefined && (fields.latitude !== now.latitude || fields.longitude !== now.longitude)) {
    changing.latitude = fields.latitude;
    changing.longitude = fields.longitude;
    changes.push({
      label: 'Map location',
      before: locationText(now.latitude, now.longitude),
      after: locationText(fields.latitude, fields.longitude),
    });
  }
  if (fields.isActive === true && !now.active) {
    changing.isActive = true;
    changes.push({ label: 'Active', before: 'No', after: 'Yes' });
  }
  if (changes.length === 0) throw new ChangeInputError(`Nothing would change: "${now.name}" already has these values.`);

  const games = await prisma.games.count({ where: { venue_id: venue.id } });
  const affects = [
    changes.some((c) => c.label === 'Name') &&
      `The new name shows everywhere the venue appears, including its ${games} past game(s).`,
    changes.some((c) => c.label === 'Map location') && LOCATION_USE,
    changes.some((c) => c.label === 'Active') && 'It can be picked for new games again.',
    changes.some((c) => c.label === 'Address') && 'The address shows on the venue pages.',
  ].filter(Boolean);

  const payload: Payload = { action: 'edit', venueId: venue.id, fields: changing };
  return waitForOwner(context, VENUE_CHANGE_KIND, payload, 'medium', {
    summary: [
      `Change the venue "${now.name}":`,
      changes.map((c) => `${c.label} from ${c.before} to ${c.after}`).join('; ') + '.',
      ...affects,
      RISK_TEXT.medium,
    ].join(' '),
    changes,
    affects: affects.join(' '),
    risk: 'medium',
  });
}

registerChangeKind<Payload>(VENUE_CHANGE_KIND, {
  async currentValues({ league }, { action, venueId, fields }) {
    const nameTaken = fields.name ? await isVenueNameTaken(fields.name, venueId) : null;
    if (action === 'create') return { nameTaken };
    const venue = await findLeagueVenue(league.id, venueId!);
    return { nameTaken, venue: venue && (venueSnapshot(venue) as VenueSnapshot) };
  },

  async apply(context, { action, venueId, fields }, changeId) {
    const actor = assistantActor(context, changeId);
    if (action === 'create') {
      const { venue } = await refusedIfRulesSayNo(() => createVenue(context.league.id, fields, actor));
      return {
        created: { id: venue.id, name: venue.name, active: venue.is_active },
        nextStep: 'Tell the owner the venue was added. The change is in the league change log (list_recent_changes).',
      };
    }
    if (fields.isActive === false) throw new ChangeRefusedError('Making a venue inactive is done on the Venues page.');
    const { venue } = await refusedIfRulesSayNo(() => updateVenue(context.league.id, venueId!, fields, actor));
    return {
      changed: { id: venue.id, name: venue.name, active: venue.is_active },
      nextStep: 'Tell the owner what changed. The change is in the league change log (list_recent_changes).',
    };
  },
});
