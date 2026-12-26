/**
 * @fileoverview Competition-aware team inventory search across TheSportsDB, ESPN and MLB.
 * @module services/team-search
 */
import type { Context } from '@cyanheads/mcp-ts-core';
import { JsonRpcErrorCode, McpError } from '@cyanheads/mcp-ts-core/errors';
import { getEspnService } from './espn/espn-service.js';
import { getMlbService } from './mlb/mlb-service.js';
import { rethrowTerminalProviderError, unavailableSource } from './provider-errors.js';
import { foldTeamText } from './team-resolver.js';
import { getTheSportsDbService } from './thesportsdb/thesportsdb-service.js';
import { LEAGUE_ROUTES, type NormalizedTeam, SUPPORTED_LEAGUES } from './types.js';

const professional = SUPPORTED_LEAGUES.filter((key) => key !== 'ncaab' && key !== 'ncaaf');
const discoveryBudgetMs = 4_000;
const concurrency = 4;
type Match = NormalizedTeam & { leagueKey: string | null };

function normalizeLabel(label: string) {
  return foldTeamText(label)
    .replace(/[\s./()_-]+/g, ' ')
    .trim();
}

function followUpSource(leagueKey: string | null): 'espn' | 'mlbstats' | null {
  if (!leagueKey) return null;
  const route = LEAGUE_ROUTES[leagueKey];
  if (!route) return null;
  return route.mlbLeagueId ? 'mlbstats' : 'espn';
}

// Some labels pair the abbreviation with the full name. Require the entire label to agree.
const leagueKeys = new Map<string, string>();
for (const [key, route] of Object.entries(LEAGUE_ROUTES)) {
  const aliases = [key, route.espnLeague, ...(route.theSportsDbLeagueAliases ?? [])].map(
    normalizeLabel,
  );
  for (const alias of aliases) {
    leagueKeys.set(alias, key);
    for (const other of aliases) leagueKeys.set(`${alias} ${other}`, key);
  }
}

function nameKey(team: Match) {
  return `${team.leagueKey}:${foldTeamText(team.displayName)}`;
}

function hasConflictingIds(a: Match, b: Match): boolean {
  return (
    (a.espnId !== null && b.espnId !== null && a.espnId !== b.espnId) ||
    (a.mlbId !== null && b.mlbId !== null && a.mlbId !== b.mlbId) ||
    (a.tsdbId !== null && b.tsdbId !== null && a.tsdbId !== b.tsdbId)
  );
}

/** A shared name cannot link sources if any provider assigns it more than one ID. */
function ambiguousNames(inventory: Match[]) {
  const ambiguous = new Set<string>();
  for (const [name, teams] of Map.groupBy(inventory, nameKey)) {
    if (teams.length < 2) continue;
    for (const field of ['espnId', 'mlbId', 'tsdbId'] as const) {
      const ids = new Set(teams.map((team) => team[field]));
      ids.delete(null);
      if (ids.size > 1) ambiguous.add(name);
    }
  }
  return ambiguous;
}

/**
 * Map each eligible TheSportsDB record to a unique follow-up displayName key when an exact
 * folded alternate name resolves unambiguously within the same league without conflicting IDs.
 */
function alternateTargetKeys(inventory: Match[], ambiguous: Set<string>): Map<Match, string> {
  const byLeagueAuth = new Map<string, Match[]>();
  for (const team of inventory) {
    if (team.leagueKey === null) continue;
    if (team.source !== followUpSource(team.leagueKey)) continue;
    const bucket = byLeagueAuth.get(team.leagueKey);
    if (bucket) bucket.push(team);
    else byLeagueAuth.set(team.leagueKey, [team]);
  }

  const claimants = new Map<string, Set<string>>();
  const addClaim = (targetKey: string, tsdbId: string) => {
    const ids = claimants.get(targetKey) ?? new Set<string>();
    ids.add(tsdbId);
    claimants.set(targetKey, ids);
  };

  for (const team of inventory) {
    if (team.source !== 'thesportsdb' || team.leagueKey === null) continue;
    const authTeams = byLeagueAuth.get(team.leagueKey);
    if (!authTeams?.length) continue;
    const foldedPrimary = foldTeamText(team.displayName);
    for (const target of authTeams) {
      if (
        (team.espnId && team.espnId === target.espnId) ||
        (team.mlbId !== null && team.mlbId === target.mlbId) ||
        (foldedPrimary !== '' &&
          foldedPrimary === foldTeamText(target.displayName) &&
          !ambiguous.has(nameKey(target)) &&
          !hasConflictingIds(team, target))
      ) {
        addClaim(nameKey(target), team.id);
      }
    }
  }

  const candidates = new Map<Match, string>();
  for (const team of inventory) {
    if (team.source !== 'thesportsdb' || team.leagueKey === null || !team.alternateNames?.length)
      continue;
    const authTeams = byLeagueAuth.get(team.leagueKey);
    if (!authTeams?.length) continue;

    const alts = new Set(team.alternateNames.map(foldTeamText).filter(Boolean));
    if (!alts.size) continue;

    const matchedKeys = new Set<string>();
    let conflict = false;
    for (const target of authTeams) {
      const foldedTarget = foldTeamText(target.displayName);
      if (!foldedTarget || !alts.has(foldedTarget)) continue;
      const key = nameKey(target);
      if (ambiguous.has(key) || hasConflictingIds(team, target)) {
        conflict = true;
        break;
      }
      matchedKeys.add(key);
    }
    if (conflict || matchedKeys.size !== 1) continue;
    const [targetKey] = matchedKeys;
    if (!targetKey) continue;
    candidates.set(team, targetKey);
    addClaim(targetKey, team.id);
  }

  const unique = new Map<Match, string>();
  for (const [team, targetKey] of candidates) {
    if ((claimants.get(targetKey)?.size ?? 0) === 1) unique.set(team, targetKey);
  }
  return unique;
}

function sameTeam(
  a: Match,
  b: Match,
  ambiguous: Set<string>,
  altTargets: Map<Match, string>,
  mergedNames: Map<Match, Set<string>>,
) {
  if (a.leagueKey !== b.leagueKey) return false;
  if (a.source === b.source) return a.id === b.id;
  if (a.tsdbId && a.tsdbId === b.tsdbId) return true;
  if (a.leagueKey === null) return false;
  if (a.espnId && a.espnId === b.espnId) return true;
  if (a.mlbId !== null && a.mlbId === b.mlbId) return true;
  if (hasConflictingIds(a, b)) return false;
  const foldedA = foldTeamText(a.displayName);
  const keyB = nameKey(b);
  if (foldedA !== '' && foldedA === foldTeamText(b.displayName) && !ambiguous.has(nameKey(a)))
    return true;
  if (b.displayName !== '' && !ambiguous.has(keyB) && mergedNames.get(a)?.has(keyB)) return true;
  if (a.source === 'thesportsdb' && b.source !== 'thesportsdb') {
    return altTargets.get(a) === keyB;
  }
  if (b.source === 'thesportsdb' && a.source !== 'thesportsdb') {
    return altTargets.get(b) === nameKey(a);
  }
  return false;
}

function merge(
  existing: Match,
  team: Match,
  verified: Set<Match>,
  mergedNames: Map<Match, Set<string>>,
) {
  existing.espnId ??= team.espnId;
  existing.mlbId ??= team.mlbId;
  existing.tsdbId ??= team.tsdbId;
  existing.venueName ??= team.venueName;
  existing.venueId ??= team.venueId;
  existing.logoUrl ??= team.logoUrl;
  if (existing.displayName !== '' || team.displayName !== '') {
    const names = mergedNames.get(existing) ?? new Set<string>();
    if (existing.displayName !== '') names.add(nameKey(existing));
    if (team.displayName !== '') names.add(nameKey(team));
    mergedNames.set(existing, names);
  }
  if (team.source === followUpSource(existing.leagueKey)) {
    verified.add(existing);
    if (team.displayName) existing.displayName = team.displayName;
  }
  if (!existing.abbreviation && team.abbreviation) existing.abbreviation = team.abbreviation;
  if (!existing.name && team.name) existing.name = team.name;
  if (!existing.location && team.location) existing.location = team.location;
}

async function tsdbSearch(query: string, request: Context, ctx: Context) {
  const deadline = new AbortController();
  const timer = setTimeout(
    () => deadline.abort(new DOMException('TheSportsDB search timed out.', 'TimeoutError')),
    discoveryBudgetMs,
  );
  const tsdbRequest = { ...request, signal: AbortSignal.any([request.signal, deadline.signal]) };
  try {
    return await getTheSportsDbService().searchTeams(query, tsdbRequest);
  } catch (error: unknown) {
    if (deadline.signal.aborted && !request.signal.aborted && !ctx.signal.aborted) return null;
    if (!(error instanceof McpError)) throw error;
    rethrowTerminalProviderError(error, ctx);
    if (
      error.code !== JsonRpcErrorCode.ServiceUnavailable &&
      error.code !== JsonRpcErrorCode.Timeout &&
      error.code !== JsonRpcErrorCode.RateLimited
    )
      throw error;
    return null;
  } finally {
    clearTimeout(timer);
    deadline.abort();
  }
}

async function espnInventories(keys: string[], ctx: Context, scoped: boolean) {
  const lists = new Map<string, NormalizedTeam[]>();
  const pending = keys.values();
  const deadline = new AbortController();
  const timer = scoped
    ? undefined
    : setTimeout(
        () => deadline.abort(new DOMException('Team discovery timed out.', 'TimeoutError')),
        discoveryBudgetMs,
      );
  const request = scoped ? ctx : { ...ctx, signal: AbortSignal.any([ctx.signal, deadline.signal]) };
  async function worker() {
    for (const key of pending) {
      if (!scoped && request.signal.aborted) return;
      const route = LEAGUE_ROUTES[key];
      if (!route) throw new Error(`Missing league route for ${key}`);
      try {
        lists.set(key, await getEspnService().getTeams(route.espnSport, route.espnLeague, request));
      } catch (error) {
        if (deadline.signal.aborted && !ctx.signal.aborted) return;
        // Discovery sends no caller input to ESPN. A rejected fixed route affects only that list.
        if (
          !scoped &&
          !ctx.signal.aborted &&
          error instanceof McpError &&
          (error.code === JsonRpcErrorCode.InvalidRequest ||
            error.code === JsonRpcErrorCode.InvalidParams ||
            error.code === JsonRpcErrorCode.ValidationError)
        )
          continue;
        if (error instanceof Error && error.name === 'AbortError') throw error;
        rethrowTerminalProviderError(error, ctx);
      }
    }
  }
  try {
    await Promise.all(Array.from({ length: Math.min(concurrency, keys.length) }, worker));
    return lists;
  } finally {
    clearTimeout(timer);
    deadline.abort();
  }
}

async function mlbInventory(ctx: Context) {
  try {
    return await getMlbService().getTeams(null, ctx);
  } catch (error) {
    rethrowTerminalProviderError(error, ctx);
    return null;
  }
}

/** Run provider deadlines concurrently. Preserve provider and route order regardless of latency. */
export async function searchTeams(query: string, league: string | undefined, ctx: Context) {
  const keys = league ? [league] : professional;
  const useTsdb = !league || Boolean(LEAGUE_ROUTES[league]?.theSportsDbLeagueAliases?.length);
  const stop = new AbortController();
  const request = { ...ctx, signal: AbortSignal.any([ctx.signal, stop.signal]) };
  const [tsdb, espn, mlb] = await Promise.all([
    useTsdb ? tsdbSearch(query, request, ctx) : [],
    espnInventories(keys, request, !!league),
    !league || league === 'mlb' ? mlbInventory(request) : [],
  ]).finally(() => stop.abort());
  ctx.signal.throwIfAborted();
  const inventory: Match[] = [];
  for (const team of tsdb ?? []) {
    const key = leagueKeys.get(normalizeLabel(team.league)) ?? null;
    if (!league || league === key) inventory.push({ ...team, leagueKey: key });
  }
  const tsdbContributed = inventory.length > 0;
  const failed: string[] = [];
  for (const key of keys) {
    const teams = espn.get(key);
    if (teams) {
      for (const team of teams) inventory.push({ ...team, leagueKey: key });
    } else failed.push(key);
  }
  const unavailableSources: Array<ReturnType<typeof unavailableSource>> = [];
  if (failed.length) {
    ctx.log.warning('ESPN team lists unavailable', { leagues: failed });
    unavailableSources.push({
      ...unavailableSource('espn', 'team_list'),
      recovery: `Retry the unavailable ESPN leagues individually: ${failed.join(', ')}.`,
    });
  }
  if (mlb) {
    for (const team of mlb) inventory.push({ ...team, leagueKey: 'mlb' });
  } else {
    ctx.log.warning('MLB teams fetch failed during find_team');
    unavailableSources.push({
      ...unavailableSource('mlbstats', 'team_list'),
      recovery: 'Retry later for the MLB StatsAPI team list (mlb).',
    });
  }
  const mlbLoaded = (!league || league === 'mlb') && mlb !== null;
  const followUpLoaded = (leagueKey: string) => {
    const source = followUpSource(leagueKey);
    if (source === 'mlbstats') return mlbLoaded;
    if (source === 'espn') return espn.has(leagueKey);
    return false;
  };
  const results = matchTeams(inventory, foldTeamText(query.trim()), followUpLoaded);
  return { results, tsdbContributed, tsdbUnavailable: tsdb === null, unavailableSources };
}

function matchTeams(
  inventory: Match[],
  query: string,
  followUpLoaded: (leagueKey: string) => boolean,
) {
  const ambiguous = ambiguousNames(inventory);
  const altTargets = alternateTargetKeys(inventory, ambiguous);
  const verified = new Set<Match>();
  const mergedNames = new Map<Match, Set<string>>();
  const results: Match[] = [];
  const aliases: Match[] = [];
  for (const team of inventory) {
    if (
      team.source === 'thesportsdb' ||
      foldTeamText(team.name).includes(query) ||
      foldTeamText(team.displayName).includes(query) ||
      foldTeamText(team.abbreviation) === query ||
      (team.source === 'espn' && foldTeamText(team.location).includes(query))
    ) {
      const existing = results.find((r) => sameTeam(r, team, ambiguous, altTargets, mergedNames));
      if (existing) merge(existing, team, verified, mergedNames);
      else {
        if (team.source === followUpSource(team.leagueKey)) verified.add(team);
        results.push(team);
      }
    } else aliases.push(team);
  }
  // Preserve the matching source as primary, then fill in IDs from other spellings (CHW vs CWS).
  for (const team of aliases) {
    const existing = results.find((r) => sameTeam(r, team, ambiguous, altTargets, mergedNames));
    if (existing) merge(existing, team, verified, mergedNames);
  }
  for (const team of results) {
    if (
      team.source === 'thesportsdb' &&
      team.leagueKey !== null &&
      !verified.has(team) &&
      followUpLoaded(team.leagueKey)
    ) {
      team.leagueKey = null;
    }
  }
  return results;
}
