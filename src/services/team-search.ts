/**
 * @fileoverview Competition-aware team inventory search across TheSportsDB, ESPN and MLB.
 * @module services/team-search
 */
import type { Context } from '@cyanheads/mcp-ts-core';
import { JsonRpcErrorCode, McpError } from '@cyanheads/mcp-ts-core/errors';
import { getEspnService } from './espn/espn-service.js';
import { getMlbService } from './mlb/mlb-service.js';
import { rethrowTerminalProviderError, unavailableSource } from './provider-errors.js';
import { getTheSportsDbService } from './thesportsdb/thesportsdb-service.js';
import { LEAGUE_ROUTES, type NormalizedTeam, SUPPORTED_LEAGUES } from './types.js';

const professional = SUPPORTED_LEAGUES.filter((key) => key !== 'ncaab' && key !== 'ncaaf');
const discoveryBudgetMs = 4_000;
const concurrency = 4;
type Match = NormalizedTeam & { leagueKey: string | null };

function normalizeLabel(label: string) {
  return label
    .toLowerCase()
    .replace(/[\s./()_-]+/g, ' ')
    .trim();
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
  return `${team.leagueKey}:${team.displayName.toLowerCase()}`;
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

function sameTeam(a: Match, b: Match, ambiguous: Set<string>) {
  if (a.leagueKey !== b.leagueKey) return false;
  if (a.source === b.source) return a.id === b.id;
  if (a.tsdbId && a.tsdbId === b.tsdbId) return true;
  if (a.leagueKey === null) return false;
  if (a.espnId && a.espnId === b.espnId) return true;
  if (a.mlbId !== null && a.mlbId === b.mlbId) return true;
  return (
    a.displayName !== '' &&
    a.displayName.toLowerCase() === b.displayName.toLowerCase() &&
    !ambiguous.has(nameKey(a))
  );
}

function merge(existing: Match, team: Match) {
  existing.espnId ??= team.espnId;
  existing.mlbId ??= team.mlbId;
  existing.tsdbId ??= team.tsdbId;
  existing.venueName ??= team.venueName;
  existing.venueId ??= team.venueId;
  existing.logoUrl ??= team.logoUrl;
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
  const stop = new AbortController();
  const request = league ? ctx : { ...ctx, signal: AbortSignal.any([ctx.signal, stop.signal]) };
  const [tsdb, espn, mlb] = await Promise.all([
    getTheSportsDbService()
      .searchTeams(query, request)
      .catch((error: unknown) => {
        if (league || !(error instanceof McpError)) throw error;
        rethrowTerminalProviderError(error, ctx);
        if (
          error.code !== JsonRpcErrorCode.ServiceUnavailable &&
          error.code !== JsonRpcErrorCode.Timeout &&
          error.code !== JsonRpcErrorCode.RateLimited
        )
          throw error;
        return null;
      }),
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
  const results = matchTeams(inventory, query.trim().toLowerCase());
  return { results, tsdbContributed, tsdbUnavailable: tsdb === null, unavailableSources };
}

function matchTeams(inventory: Match[], query: string) {
  const ambiguous = ambiguousNames(inventory);
  const results: Match[] = [];
  const aliases: Match[] = [];
  for (const team of inventory) {
    if (
      team.source === 'thesportsdb' ||
      team.name.toLowerCase().includes(query) ||
      team.displayName.toLowerCase().includes(query) ||
      team.abbreviation.toLowerCase() === query ||
      (team.source === 'espn' && team.location.toLowerCase().includes(query))
    ) {
      const existing = results.find((r) => sameTeam(r, team, ambiguous));
      if (existing) merge(existing, team);
      else results.push(team);
    } else aliases.push(team);
  }
  // Preserve the matching source as primary, then fill in IDs from other spellings (CHW vs CWS).
  for (const team of aliases) {
    const existing = results.find((r) => sameTeam(r, team, ambiguous));
    if (existing) merge(existing, team);
  }
  return results;
}
