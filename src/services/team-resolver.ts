/**
 * @fileoverview Deterministic single-team selection shared by team and schedule tools.
 * @module services/team-resolver
 */
import type { NormalizedTeam } from './types.js';

const LATIN_FOLD = new Map<string, string>([
  ['ø', 'o'],
  ['ł', 'l'],
  ['đ', 'd'],
  ['ð', 'd'],
  ['ß', 'ss'],
  ['æ', 'ae'],
  ['œ', 'oe'],
  ['ı', 'i'],
]);

/**
 * Fold case, combining diacritics, and non-NFD Latin letters for team-name comparison.
 * Strips pre-existing combining marks before NFD so unsorted mark runs stay linear-time.
 */
export function foldTeamText(value: string): string {
  return value
    .toLowerCase()
    .replace(/\p{M}+/gu, '')
    .normalize('NFD')
    .replace(/\p{M}+/gu, '')
    .replace(/[øłđðßæœı]/g, (ch) => LATIN_FOLD.get(ch) ?? ch);
}

/** Prefer exact full names/abbreviations, otherwise retain every partial-name candidate. */
export function teamCandidates(teams: NormalizedTeam[], selector: string): NormalizedTeam[] {
  const query = foldTeamText(selector.trim());
  const exact = teams.filter(
    (team) => foldTeamText(team.displayName) === query || foldTeamText(team.abbreviation) === query,
  );
  return exact.length
    ? exact
    : teams.filter(
        (team) =>
          foldTeamText(team.name).includes(query) ||
          foldTeamText(team.displayName).includes(query) ||
          foldTeamText(team.location).includes(query),
      );
}

/** Candidate details fit both the structured error and the recovery message. */
export function ambiguityDetails(candidates: NormalizedTeam[]) {
  const records = candidates.map((team) => ({
    name: team.displayName,
    abbreviation: team.abbreviation,
    id: team.id,
  }));
  const firstName = foldTeamText(records[0]?.name ?? '');
  const firstAbbr = foldTeamText(records[0]?.abbreviation ?? '');
  const indistinguishable = records.every(
    (team) =>
      foldTeamText(team.name) === firstName && foldTeamText(team.abbreviation) === firstAbbr,
  );
  const guidance = indistinguishable
    ? 'Full names and abbreviations cannot distinguish these records. Team IDs are for reference only'
    : 'Choose an exact full name or abbreviation';
  return {
    candidates: records,
    recovery: {
      hint: `${guidance}: ${records.map((team) => `${team.name} (${team.abbreviation}) [${team.id}]`).join('; ')}.`,
    },
  };
}
