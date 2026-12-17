/**
 * Roughly where the venue is, for the weather on the TV screen. Anyone can open
 * that screen while only admins may see a venue's address, so this is rounded to
 * one decimal (about 10 km). Null when the venue has no map position.
 *
 * Plain ESM so server.mts can import it too.
 *
 * @param {unknown} latitude
 * @param {unknown} longitude
 */
export function weatherLocation(latitude, longitude) {
  if (latitude == null || longitude == null) return null;
  /** @param {unknown} value */
  const round = (value) => Math.round(Number(value) * 10) / 10;
  return { latitude: round(latitude), longitude: round(longitude) };
}
