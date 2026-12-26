/**
 * @fileoverview Read overall standings totals without treating missing values as zero.
 * @module services/standing-totals
 */

function count(value: unknown, minimum = 0): number | null {
  const number = typeof value === 'string' && /^[+-]?\d+$/.test(value) ? Number(value) : value;
  return typeof number === 'number' && Number.isSafeInteger(number) && number >= minimum
    ? number
    : null;
}

/** Totals may be signed only for differential. Clinch codes belong to the provider. */
export function standingTotals(stats: {
  gamesPlayed: unknown;
  pointsFor: unknown;
  pointsAgainst: unknown;
  pointDifferential: unknown;
  clincher: unknown;
}) {
  return {
    gamesPlayed: count(stats.gamesPlayed),
    pointsFor: count(stats.pointsFor),
    pointsAgainst: count(stats.pointsAgainst),
    pointDifferential: count(stats.pointDifferential, Number.MIN_SAFE_INTEGER),
    clincher: typeof stats.clincher === 'string' && stats.clincher.trim() ? stats.clincher : null,
  };
}
