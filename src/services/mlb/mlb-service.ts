/**
 * @fileoverview MLB StatsAPI service — schedule, standings, teams, and rosters.
 * @module services/mlb/mlb-service
 */

import { type Context, z } from '@cyanheads/mcp-ts-core';
import type { AppConfig } from '@cyanheads/mcp-ts-core/config';
import {
  JsonRpcErrorCode,
  McpError,
  notFound,
  serviceUnavailable,
  timeout,
} from '@cyanheads/mcp-ts-core/errors';
import type { StorageService } from '@cyanheads/mcp-ts-core/storage';
import { withRetry } from '@cyanheads/mcp-ts-core/utils';
import { fetchProviderText } from '../fetch-provider-text.js';
import { rethrowTerminalProviderError, unavailableSource } from '../provider-errors.js';
import { standingTotals } from '../standing-totals.js';
import type { GameDetail, NormalizedGame, NormalizedStanding, NormalizedTeam } from '../types.js';
import { normalizeMlbGameDetail } from './mlb-game-detail.js';

const MLB_BASE = 'https://statsapi.mlb.com/api/v1';

const seasonTypes = ['R', 'F', 'D', 'L', 'W'];
const scheduleFields =
  'dates,date,games,gamePk,gameType,gameDate,status,abstractGameState,detailedState,teams,home,away,team,id,name,abbreviation,teamCode,score,linescore,currentInning,inningHalf,venue';
const SeasonSchedule = z.object({
  dates: z.array(
    z.object({
      date: z.string().min(1),
      games: z.array(
        z.looseObject({
          gamePk: z.int().positive(),
          gameDate: z.iso.datetime(),
          gameType: z.string().min(1),
          status: z.object({
            abstractGameState: z.enum(['Preview', 'Live', 'Final']),
            detailedState: z.string().nullish(),
          }),
        }),
      ),
    }),
  ),
});

const TeamInventory = z.object({
  teams: z.array(
    z.object({
      id: z.int().positive(),
      name: z.string().nullish(),
      teamName: z.string().nullish(),
      abbreviation: z.string().nullish(),
      locationName: z.string().nullish(),
      franchiseName: z.string().nullish(),
      venue: z
        .object({ id: z.union([z.number(), z.string()]).nullish(), name: z.string().nullish() })
        .nullish(),
    }),
  ),
});

/** Maps MLB abstractGameState to normalized status. */
function mapMlbStatus(abstractState: string, detailedState: string): NormalizedGame['status'] {
  if (abstractState === 'Live') return 'in-progress';
  if (abstractState === 'Final') {
    if (detailedState.includes('Postponed')) return 'postponed';
    if (detailedState.includes('Cancelled')) return 'cancelled';
    return 'final';
  }
  return 'scheduled';
}

export class MlbService {
  /** Resolve a gamePk with the v1.1 live feed, including inning and scoring-play data. */
  async getGame(gamePk: string, ctx: Context): Promise<GameDetail> {
    let data: unknown;
    try {
      data = await this.fetchJson(
        `https://statsapi.mlb.com/api/v1.1/game/${gamePk}/feed/live`,
        ctx,
      );
    } catch (error: unknown) {
      if (
        !ctx.signal.aborted &&
        error instanceof McpError &&
        error.code === JsonRpcErrorCode.InvalidParams
      ) {
        let body: { messageNumber?: unknown; message?: unknown } | undefined;
        try {
          body = JSON.parse(String(error.data?.body ?? ''));
        } catch {
          /* An unrelated non-JSON failure retains its original classification. */
        }
        if (body?.messageNumber === 11 && body.message === `Invalid Request with value: ${gamePk}`)
          throw notFound(
            'No MLB game exists for this ID.',
            { reason: 'game_not_found' },
            { cause: error },
          );
      }
      throw error;
    }
    return normalizeMlbGameDetail(data, gamePk);
  }

  private fetchJson<T>(url: string, ctx: Context, startedAtMs?: number): Promise<T> {
    // Share 50 seconds across inventory, roster and season reads, including retry backoffs.
    const deadlineMs =
      startedAtMs == null ? 30_000 : Math.min(30_000, startedAtMs + 50_000 - Date.now());
    if (deadlineMs <= 0) throw timeout('MLB team request deadline exceeded.');
    return withRetry(
      async (attempt) => {
        const text = await fetchProviderText(url, ctx, attempt);
        if (/^\s*<(!DOCTYPE\s+html|html[\s>])/i.test(text)) {
          throw serviceUnavailable('MLB StatsAPI returned HTML instead of JSON.');
        }
        try {
          return JSON.parse(text) as T;
        } catch {
          throw serviceUnavailable('MLB StatsAPI returned non-JSON response.');
        }
      },
      {
        operation: 'MlbService.fetchJson',
        baseDelayMs: 1000,
        signal: ctx.signal,
        deadlineMs,
      },
    );
  }

  /** Fetch schedule for a given date (YYYY-MM-DD). Null date returns today. */
  getSchedule(date: string | null, ctx: Context): Promise<NormalizedGame[]> {
    const dateParam = date ? `&date=${date}` : '';
    const url = `${MLB_BASE}/schedule?sportId=1&hydrate=team,linescore,decisions${dateParam}`;
    ctx.log.debug('MLB schedule fetch', { date });

    return this.fetchSchedule(url, ctx);
  }

  /** Fetch an inclusive league-wide schedule range in YYYY-MM-DD format. */
  getScheduleRange(dateFrom: string, dateTo: string, ctx: Context): Promise<NormalizedGame[]> {
    const url = `${MLB_BASE}/schedule?sportId=1&hydrate=team,linescore,decisions&startDate=${dateFrom}&endDate=${dateTo}`;
    ctx.log.debug('MLB schedule range fetch', { dateFrom, dateTo });

    return this.fetchSchedule(url, ctx);
  }

  /** Fetch a team's inclusive provider-calendar range using the shared transport and normalization. */
  getTeamScheduleRange(
    teamId: number,
    dateFrom: string,
    dateTo: string,
    ctx: Context,
  ): Promise<NormalizedGame[]> {
    return this.fetchSchedule(
      `${MLB_BASE}/schedule?sportId=1&hydrate=team,linescore,decisions&teamId=${teamId}&startDate=${dateFrom}&endDate=${dateTo}`,
      ctx,
    );
  }

  /** Query adjacent seasons only for missing sides of the current UTC year's schedule. */
  async getTeamSeasonSchedule(teamId: number, ctx: Context, startedAtMs: number) {
    const year = new Date(startedAtMs).getUTCFullYear();
    const read = async (season: number) => {
      const url = `${MLB_BASE}/schedule?sportId=1&teamId=${teamId}&season=${season}&gameType=${seasonTypes.join(',')}&hydrate=team,linescore&fields=${scheduleFields}`;
      const parsed = SeasonSchedule.safeParse(await this.fetchJson<unknown>(url, ctx, startedAtMs));
      if (!parsed.success) throw serviceUnavailable('MLB returned an invalid season schedule.');
      for (const day of parsed.data.dates)
        day.games = day.games.filter((game) => seasonTypes.includes(game.gameType));
      return { season, games: this.normalizeSchedule(parsed.data.dates) };
    };
    const current = await read(year);
    const adjacent: number[] = [];
    if (!current.games.some((game) => game.status === 'final')) adjacent.push(year - 1);
    if (
      !current.games.some(
        (game) => game.status === 'scheduled' && Date.parse(game.startTimeUtc) >= startedAtMs,
      )
    )
      adjacent.push(year + 1);
    const extra = await Promise.all(
      adjacent.map(async (season) => {
        try {
          return await read(season);
        } catch (error) {
          if (!(error instanceof McpError)) throw error;
          // Both season and team ID come from the service, so an adjacent HTTP rejection cannot be corrected by the caller.
          if (ctx.signal.aborted || (error.data?.status !== 400 && error.data?.status !== 422))
            rethrowTerminalProviderError(error, ctx);
          return { season, games: null };
        }
      }),
    );
    const unavailableSeasons = extra.filter((row) => !row.games).map((row) => row.season);
    const seasons = [...extra, current];
    // The current season wins when a game is listed more than once.
    const games = new Map<string, NormalizedGame>();
    for (const row of seasons) for (const game of row.games ?? []) games.set(game.id, game);
    const labels = seasons
      .sort((a, b) => a.season - b.season)
      .map(
        (row) =>
          `${row.season}${!row.games ? ' (unavailable)' : row.games.length ? '' : ' (empty)'}`,
      );
    return {
      games: [...games.values()],
      scope: `MLB regular season and postseason: ${labels.join(', ')}.${unavailableSeasons.length ? ' Partial schedule. Retry later for unavailable seasons.' : ''}`,
      ...(unavailableSeasons.length ? { unavailableSeasons } : {}),
    };
  }

  private async fetchSchedule(url: string, ctx: Context): Promise<NormalizedGame[]> {
    const data = await this.fetchJson<{ dates?: unknown[] }>(url, ctx);
    return this.normalizeSchedule(data?.dates ?? []);
  }

  private normalizeSchedule(dates: unknown[]): NormalizedGame[] {
    const games: NormalizedGame[] = [];

    for (const d of dates) {
      const dateObj = d as Record<string, unknown>;
      const gameList = (dateObj.games as unknown[]) ?? [];

      for (const g of gameList) {
        const game = g as Record<string, unknown>;
        const teams = game.teams as Record<string, unknown> | undefined;
        const homeRaw = teams?.home as Record<string, unknown> | undefined;
        const awayRaw = teams?.away as Record<string, unknown> | undefined;
        const homeTeamRaw = homeRaw?.team as Record<string, unknown> | undefined;
        const awayTeamRaw = awayRaw?.team as Record<string, unknown> | undefined;

        const status = game.status as Record<string, unknown> | undefined;
        const abstractState = String(status?.abstractGameState ?? 'Preview');
        const detailedState = String(status?.detailedState ?? 'Scheduled');

        const linescore = game.linescore as Record<string, unknown> | undefined;
        const currentInning =
          linescore?.currentInning != null ? Number(linescore.currentInning) : null;
        const inningHalf = linescore?.inningHalf != null ? String(linescore.inningHalf) : null;

        const homeScore = homeRaw?.score != null ? String(homeRaw.score) : null;
        const awayScore = awayRaw?.score != null ? String(awayRaw.score) : null;

        const homeAbbr = String(homeTeamRaw?.abbreviation ?? homeTeamRaw?.teamCode ?? '');
        const awayAbbr = String(awayTeamRaw?.abbreviation ?? awayTeamRaw?.teamCode ?? '');

        games.push({
          ...(typeof dateObj.date === 'string' ? { providerDate: dateObj.date } : {}),
          id: `mlb:${String(game.gamePk ?? '')}`,
          shortName: `${awayAbbr} @ ${homeAbbr}`,
          homeTeam: {
            id: `mlb:${String(homeTeamRaw?.id ?? '')}`,
            name: String(homeTeamRaw?.name ?? ''),
            abbreviation: homeAbbr,
            score: homeScore,
          },
          awayTeam: {
            id: `mlb:${String(awayTeamRaw?.id ?? '')}`,
            name: String(awayTeamRaw?.name ?? ''),
            abbreviation: awayAbbr,
            score: awayScore,
          },
          status: mapMlbStatus(abstractState, detailedState),
          statusDetail: typeof status?.detailedState === 'string' ? status.detailedState : null,
          period: currentInning,
          clock: inningHalf,
          startTimeUtc: String(game.gameDate ?? ''),
          venue:
            (game.venue as Record<string, unknown>)?.name != null
              ? String((game.venue as Record<string, unknown>).name)
              : null,
          source: 'mlbstats' as const,
        });
      }
    }
    return games;
  }

  /** Fetch all MLB teams for a season. */
  async getTeams(season: string | null, ctx: Context): Promise<NormalizedTeam[]> {
    const seasonParam = season ? `&season=${season}` : '';
    const url = `${MLB_BASE}/teams?sportId=1${seasonParam}`;
    ctx.log.debug('MLB teams fetch', { season });

    const data = await this.fetchJson<unknown>(url, ctx);
    const inventory = TeamInventory.safeParse(data);
    if (!inventory.success) throw serviceUnavailable('MLB StatsAPI returned an invalid team list.');

    return inventory.data.teams.map((team) => ({
      id: `mlb:${team.id}`,
      espnId: null,
      mlbId: team.id,
      tsdbId: null,
      name: team.teamName ?? team.name ?? '',
      abbreviation: team.abbreviation ?? '',
      location: team.locationName ?? team.franchiseName ?? '',
      displayName: team.name ?? '',
      league: 'mlb',
      logoUrl: null,
      venueId: team.venue?.id != null ? String(team.venue.id) : null,
      venueName: team.venue?.name ?? null,
      source: 'mlbstats' as const,
    }));
  }

  /** Fetch standings for a season (defaults to current year). */
  async getStandings(season: string | null, ctx: Context): Promise<NormalizedStanding[]> {
    const yr = season ?? new Date().getFullYear().toString();
    const url = `${MLB_BASE}/standings?leagueId=103,104&season=${yr}&hydrate=division,league`;
    ctx.log.debug('MLB standings fetch', { season: yr });

    // Fetch teams in parallel to build an id→abbreviation map.
    // The standings endpoint omits team abbreviation; the teams endpoint has it.
    const [data, teams] = await Promise.all([
      this.fetchJson<{ records?: unknown[] }>(url, ctx),
      this.getTeams(yr, ctx).catch((error: unknown) => {
        rethrowTerminalProviderError(error, ctx);
        ctx.enrich({
          unavailableSources: [unavailableSource('mlbstats', 'standings_team_metadata')],
        });
        return [];
      }),
    ]);

    const abbrevMap = new Map<string, string>();
    for (const team of teams) {
      if (team.abbreviation) abbrevMap.set(String(team.mlbId), team.abbreviation);
    }

    const records = data?.records ?? [];
    const standings: NormalizedStanding[] = [];

    for (const rec of records) {
      const record = rec as Record<string, unknown>;
      const teamRecords = (record.teamRecords as unknown[]) ?? [];
      const groupRows: NormalizedStanding[] = [];

      for (const tr of teamRecords) {
        const t = tr as Record<string, unknown>;
        const team = t.team as Record<string, unknown> | undefined;
        const teamId = String(team?.id ?? '');

        const position =
          typeof t.divisionRank === 'string' || typeof t.divisionRank === 'number'
            ? Number(t.divisionRank)
            : Number.NaN;
        groupRows.push({
          ...standingTotals({
            gamesPlayed: t.gamesPlayed,
            pointsFor: t.runsScored,
            pointsAgainst: t.runsAllowed,
            pointDifferential: t.runDifferential,
            clincher: t.clinchIndicator,
          }),
          group: (record.division as { name?: string } | undefined)?.name ?? null,
          overtimeLosses: null,
          rank: Number.isInteger(position) && position > 0 ? position : null,
          team: {
            id: `mlb:${teamId}`,
            name: String(team?.name ?? ''),
            abbreviation: abbrevMap.get(teamId) ?? String(team?.abbreviation ?? ''),
          },
          wins: typeof t.wins === 'number' ? t.wins : parseInt(String(t.wins ?? '0'), 10) || 0,
          losses:
            typeof t.losses === 'number' ? t.losses : parseInt(String(t.losses ?? '0'), 10) || 0,
          ties: null,
          points: null,
          winningPercentage: t.winningPercentage != null ? String(t.winningPercentage) : null,
          divisionRank: t.divisionRank != null ? String(t.divisionRank) : null,
          streak:
            (t.streak as Record<string, unknown>)?.streakCode != null
              ? String((t.streak as Record<string, unknown>).streakCode)
              : null,
          gamesBehind: t.gamesBack != null ? String(t.gamesBack) : null,
          source: 'mlbstats' as const,
        });
      }
      groupRows.sort((a, b) => (a.rank ?? Infinity) - (b.rank ?? Infinity));
      standings.push(...groupRows);
    }
    return standings;
  }

  /** Fetch active roster for a team. */
  async getTeamRoster(
    teamId: number,
    season: string | null,
    ctx: Context,
    startedAtMs: number,
  ): Promise<Array<{ name: string; position: string; jerseyNumber: string | null }>> {
    const seasonParam = season ? `&season=${season}` : '';
    const url = `${MLB_BASE}/teams/${teamId}/roster?rosterType=active${seasonParam}`;
    ctx.log.debug('MLB roster fetch', { teamId, season });

    const data = await this.fetchJson<{ roster?: unknown[] }>(url, ctx, startedAtMs);
    const roster = data?.roster ?? [];

    return roster.map((p) => {
      const player = p as Record<string, unknown>;
      const person = player.person as Record<string, unknown> | undefined;
      const pos = player.position as Record<string, unknown> | undefined;
      return {
        name: String(person?.fullName ?? ''),
        position: String(pos?.abbreviation ?? pos?.name ?? ''),
        jerseyNumber: player.jerseyNumber != null ? String(player.jerseyNumber) : null,
      };
    });
  }
}

// --- Init/accessor pattern ---

let _service: MlbService | undefined;

export function initMlbService(_config: AppConfig, _storage: StorageService): void {
  _service = new MlbService();
}

export function getMlbService(): MlbService {
  if (!_service) throw new Error('MlbService not initialized — call initMlbService() in setup()');
  return _service;
}
