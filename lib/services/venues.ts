import type { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { ChangeActor, recordChanges } from '@/lib/services/change-log';
import { isUniqueViolation, ServiceError } from '@/lib/services/errors';

/**
 * Saving a league's venues. The admin Venues page and the league assistant both
 * save through here, so both follow the same rules and every change lands in the
 * league change log (kind "venue", target the venue id).
 */

export const VENUE_KIND = 'venue';

/** What the admin page sends. Undefined means "leave as it is". */
export interface VenueInput {
  name?: string;
  address?: string | null;
  notes?: string | null;
  isActive?: boolean;
  latitude?: number | string | null;
  longitude?: number | string | null;
  checkinRadiusMeters?: number | string | null;
}

type VenueRow = Prisma.venuesGetPayload<object>;

/** A venue as the change log keeps it. */
export function venueSnapshot(venue: VenueRow) {
  return {
    name: venue.name,
    address: venue.address,
    notes: venue.notes,
    active: venue.is_active,
    latitude: venue.latitude !== null ? Number(venue.latitude) : null,
    longitude: venue.longitude !== null ? Number(venue.longitude) : null,
    checkinRadiusMeters: venue.checkin_radius_meters,
  };
}
export type VenueSnapshot = ReturnType<typeof venueSnapshot>;

const NAME_TAKEN = 'A venue with this name already exists';

/** Empty means none, as on the admin page. */
const coordinate = (value: VenueInput['latitude']) =>
  value !== undefined && value !== null && value !== '' ? (value as Prisma.Decimal | number | string) : null;
const hasRadius = (value: VenueInput['checkinRadiusMeters']) => value !== undefined && value !== null && value !== '';

/**
 * Venue names are unique across Open Bar League, not just in one league. Says
 * whether another venue has this name, without saying whose it is.
 */
export async function isVenueNameTaken(name: string, exceptId?: number): Promise<boolean> {
  const row = await prisma.venues.findFirst({
    where: { name: name.trim(), ...(exceptId !== undefined && { NOT: { id: exceptId } }) },
    select: { id: true },
  });
  return row !== null;
}

export async function createVenue(leagueId: number, input: VenueInput, actor: ChangeActor) {
  const name = input.name?.trim();
  if (!name) throw new ServiceError('Name is required');
  try {
    return await prisma.$transaction(async (tx) => {
      const venue = await tx.venues.create({
        data: {
          league_id: leagueId,
          name,
          address: input.address?.trim() || null,
          notes: input.notes || null,
          is_active: input.isActive !== undefined ? Boolean(input.isActive) : true,
          latitude: coordinate(input.latitude),
          longitude: coordinate(input.longitude),
          ...(hasRadius(input.checkinRadiusMeters) && {
            checkin_radius_meters: parseInt(String(input.checkinRadiusMeters)),
          }),
        },
      });
      const changeId = await recordChanges(tx, leagueId, actor, [
        { kind: VENUE_KIND, target: String(venue.id), before: null, after: venueSnapshot(venue) },
      ]);
      return { venue, changeId };
    });
  } catch (error) {
    if (isUniqueViolation(error)) throw new ServiceError(NAME_TAKEN, 409);
    throw error;
  }
}

/** The venue, if it belongs to the league. */
export function findLeagueVenue(leagueId: number, venueId: number) {
  return prisma.venues.findFirst({ where: { id: venueId, league_id: leagueId } });
}

export async function updateVenue(leagueId: number, venueId: number, input: VenueInput, actor: ChangeActor) {
  try {
    return await prisma.$transaction(async (tx) => {
      const existing = await tx.venues.findFirst({ where: { id: venueId, league_id: leagueId } });
      if (!existing) throw new ServiceError('Venue not found', 404);
      const venue = await tx.venues.update({
        where: { id: venueId },
        data: {
          ...(input.name !== undefined && { name: input.name.trim() }),
          ...(input.address !== undefined && { address: input.address?.trim() || null }),
          ...(input.notes !== undefined && { notes: input.notes || null }),
          ...(input.isActive !== undefined && { is_active: Boolean(input.isActive) }),
          ...(input.latitude !== undefined && { latitude: coordinate(input.latitude) }),
          ...(input.longitude !== undefined && { longitude: coordinate(input.longitude) }),
          ...(hasRadius(input.checkinRadiusMeters) && {
            checkin_radius_meters: parseInt(String(input.checkinRadiusMeters)),
          }),
        },
      });
      const before = venueSnapshot(existing);
      const after = venueSnapshot(venue);
      const changed = JSON.stringify(before) !== JSON.stringify(after);
      const changeId = await recordChanges(
        tx,
        leagueId,
        actor,
        changed ? [{ kind: VENUE_KIND, target: String(venueId), before, after }] : []
      );
      return { venue, changeId };
    });
  } catch (error) {
    if (isUniqueViolation(error)) throw new ServiceError(NAME_TAKEN, 409);
    throw error;
  }
}

/** Only a venue no game or tournament uses can be deleted; others are made inactive. */
export async function deleteVenue(leagueId: number, venueId: number, actor: ChangeActor) {
  const existing = await findLeagueVenue(leagueId, venueId);
  if (!existing) throw new ServiceError('Venue not found', 404);

  const gameCount = await prisma.games.count({ where: { venue_id: venueId } });
  if (gameCount > 0) {
    throw new ServiceError(`Cannot delete: ${gameCount} game(s) use this venue. Mark it inactive instead.`, 409);
  }
  const draftCount = await prisma.tournamentDraft.count({ where: { venue_id: venueId } });
  if (draftCount > 0) {
    throw new ServiceError(
      `Cannot delete: ${draftCount} tournament draft(s) use this venue. Mark it inactive instead.`,
      409
    );
  }

  await prisma.$transaction(async (tx) => {
    await tx.venues.delete({ where: { id: venueId } });
    await recordChanges(tx, leagueId, actor, [
      { kind: VENUE_KIND, target: String(venueId), before: venueSnapshot(existing), after: null },
    ]);
  });
}
