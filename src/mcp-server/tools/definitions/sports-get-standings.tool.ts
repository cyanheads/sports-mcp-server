/**
 * @fileoverview sports_get_standings tool — current or historical league standings.
 * @module mcp-server/tools/definitions/sports-get-standings.tool
 */

import { tool, z } from '@cyanheads/mcp-ts-core';
import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { getEspnService } from '@/services/espn/espn-service.js';
import { getMlbService } from '@/services/mlb/mlb-service.js';
import { UnavailableSources } from '@/services/provider-errors.js';
import { LEAGUE_ROUTES, type NormalizedStanding } from '@/services/types.js';
import { inline } from '../formatting.js';

const LEAGUE_ENUM = z.enum([
  'nfl',
  'nba',
  'mlb',
  'nhl',
  'epl',
  'mls',
  'laliga',
  'bundesliga',
  'seriea',
  'ligue1',
  'ucl',
  'ncaaf',
  'ncaab',
]);

export const sportsGetStandings = tool('sports_get_standings', {
  description:
    'Current or historical league standings with group, record, games played, scoring totals, differential, clinch markers, streak and games behind where available. Soccer and NHL tables include standings points. Provider ranks preserve ties and are null when unavailable. Omit season for current standings. Pages default to 100 rows, capped at 200. Continue with nextOffset and the same league and season.',

  annotations: { readOnlyHint: true, openWorldHint: true },

  input: z.object({
    limit: z
      .number()
      .int()
      .positive()
      .max(Number.MAX_SAFE_INTEGER)
      .optional()
      .describe(
        'Standings rows per page, default 100; values above 200 are clamped and disclosed.',
      ),
    offset: z
      .number()
      .int()
      .nonnegative()
      .max(Number.MAX_SAFE_INTEGER)
      .optional()
      .describe(
        'Zero-based standings offset, default 0. Continue with nextOffset and the same league and season.',
      ),
    league: LEAGUE_ENUM.describe(
      'League identifier. Supported: nfl, nba, mlb, nhl, epl, mls, laliga, bundesliga, seriea, ligue1, ucl, ncaaf, ncaab.',
    ),
    season: z
      .string()
      .regex(/^\d{4}$/, 'Season must be a 4-digit year, e.g. "2025".')
      .optional()
      .describe('Season year, e.g. "2025". Omit for the current season.'),
  }),

  output: z.object({
    standings: z
      .array(
        z
          .object({
            rank: z
              .number()
              .nullable()
              .describe('Provider rank within the group (1-based), null when unavailable.'),
            group: z
              .string()
              .nullable()
              .describe(
                'Upstream ranking group, conference, table, or MLB division name; null when unavailable.',
              ),
            team: z
              .object({
                id: z.string().describe('Source-prefixed team ID.'),
                name: z.string().describe('Full team name.'),
                abbreviation: z.string().describe('Team abbreviation, e.g. "SEA" or "NYY".'),
              })
              .describe('Team identification.'),
            wins: z.number().describe('Number of wins.'),
            losses: z.number().describe('Number of losses.'),
            ties: z.number().nullable().describe('Number of ties (null if not applicable).'),
            overtimeLosses: z
              .number()
              .nullable()
              .describe('NHL overtime losses; null when unavailable or inapplicable.'),
            points: z.number().nullable().describe('Points total (used in NHL and soccer).'),
            gamesPlayed: z.number().nullable().describe('Games played, null when not reported.'),
            pointsFor: z
              .number()
              .nullable()
              .describe('Points, goals or runs scored, null when unavailable.'),
            pointsAgainst: z
              .number()
              .nullable()
              .describe('Points, goals or runs conceded, null when unavailable.'),
            pointDifferential: z
              .number()
              .nullable()
              .describe('Provider scoring differential for the season, null when unavailable.'),
            clincher: z
              .string()
              .nullable()
              .describe(
                'Provider clinch or elimination code, null when absent. Meanings vary by league.',
              ),
            winningPercentage: z
              .string()
              .nullable()
              .describe('Win percentage as a decimal string (NFL/NBA/MLB). Null for NHL.'),
            divisionRank: z.string().nullable().describe('Division rank string, if available.'),
            streak: z.string().nullable().describe('Current streak code, e.g. W3 or L2.'),
            gamesBehind: z.string().nullable().describe('Games behind division leader.'),
            source: z
              .enum(['espn', 'mlbstats'])
              .describe('Data source that provided this standings entry.'),
          })
          .describe('A single team standing entry.'),
      )
      .describe(
        'Provider groups in source order; ranked rows sorted by group position, stable ties, unknown ranks last.',
      ),
    league: z.string().describe('The league queried.'),
    season: z.string().nullable().describe('The season queried, or null if current.'),
    source: z.enum(['espn', 'mlbstats']).describe('Primary data source used.'),
  }),

  enrichment: {
    availableStandings: z.number().describe('Total standings rows in the acquired league season.'),
    totalReturned: z.number().describe('Standings rows returned on this page.'),
    effectiveLimit: z.number().describe('Applied page limit, at most 200.'),
    offset: z.number().describe('Applied zero-based standings offset.'),
    truncated: z.boolean().describe('Whether standings rows remain after this page.'),
    nextOffset: z
      .number()
      .optional()
      .describe('Next standings offset; repeat the same league and season.'),
    unavailableSources: UnavailableSources,
    notice: z
      .string()
      .optional()
      .describe(
        'Informational note, e.g. "Season not currently active" when standings are unavailable during the off-season.',
      ),
  },

  enrichmentTrailer: {
    unavailableSources: {
      render: (sources) =>
        sources
          ?.map((s) => `${s.source} / ${s.operation}: ${s.reason}. ${s.recovery}`)
          .join('\n') ?? '',
    },
  },

  errors: [
    {
      reason: 'season_not_found',
      code: JsonRpcErrorCode.NotFound,
      when: 'An explicit season year returned no standings or could not be verified against the provider season metadata.',
      recovery: 'Try a recent year or omit the season parameter to get current standings.',
    },
  ],

  async handler(input, ctx) {
    // biome-ignore lint/style/noNonNullAssertion: Zod enum guarantees input.league is always a key in LEAGUE_ROUTES
    const route = LEAGUE_ROUTES[input.league]!;
    ctx.log.info('Fetching standings', { league: input.league, season: input.season });

    let standings: NormalizedStanding[];
    let source: 'espn' | 'mlbstats';

    if (route.mlbLeagueId) {
      standings = await getMlbService().getStandings(input.season ?? null, ctx);
      source = 'mlbstats';
    } else {
      standings = await getEspnService().getStandings(
        route.espnSport,
        route.espnLeague,
        input.season ?? null,
        ctx,
      );
      source = 'espn';
    }

    const availableStandings = standings.length;
    const effectiveLimit = Math.min(input.limit ?? 100, 200);
    const offset = input.offset ?? 0;
    const page = standings.slice(offset, offset + effectiveLimit);
    const truncated = offset + page.length < availableStandings;
    ctx.enrich({
      availableStandings,
      totalReturned: page.length,
      effectiveLimit,
      offset,
      truncated,
      ...(truncated ? { nextOffset: offset + page.length } : {}),
    });
    const notices = [
      ...((input.limit ?? 100) > effectiveLimit
        ? [`Requested limit ${input.limit} clamped to 200.`]
        : []),
      ...(availableStandings && !page.length
        ? [`Offset ${offset} is past the ${availableStandings} available standings.`]
        : []),
      ...(truncated ? ['Continue with nextOffset and the same league and season.'] : []),
    ];

    if (availableStandings === 0) {
      // When a season was explicitly requested and not found, that is a hard error.
      // When no season was provided, the league is likely in its off-season — return
      // empty standings with a notice rather than throwing.
      if (input.season) {
        throw ctx.fail(
          'season_not_found',
          `No standings data found for ${input.league} season ${input.season}.`,
          { ...ctx.recoveryFor('season_not_found') },
        );
      }
      notices.unshift(
        'Season not currently active — standings are unavailable during the off-season.',
      );
    }

    if (notices.length) ctx.enrich.notice(notices.join(' '));

    return {
      standings: page,
      league: input.league,
      season: input.season ?? null,
      source,
    };
  },

  format: (result) => {
    const seasonLabel = result.season ? ` ${result.season}` : '';
    const lines: string[] = [
      inline`**${result.league.toUpperCase()}${seasonLabel} Standings** (league: ${result.league}, source: ${result.source})\n`,
    ];

    for (const s of result.standings) {
      const tiesStr = s.ties != null ? ` ${s.ties}T` : '';
      const overtimeStr = s.overtimeLosses != null ? ` ${s.overtimeLosses}OTL` : '';
      const ptsStr = s.points != null ? ` ${s.points}pts` : '';
      const record = `${s.wins}W ${s.losses}L${tiesStr}${overtimeStr}${ptsStr}`;
      const group = s.group ? ` | group:${s.group}` : '';
      const pct = s.winningPercentage ? ` pct:${s.winningPercentage}` : '';
      const streak = s.streak ? ` | streak:${s.streak}` : '';
      const gb = s.gamesBehind ? ` | GB:${s.gamesBehind}` : '';
      const divRank = s.divisionRank ? ` | divRank:${s.divisionRank}` : '';
      const played = s.gamesPlayed != null ? ` | GP:${s.gamesPlayed}` : '';
      const scored = s.pointsFor != null ? ` | for:${s.pointsFor}` : '';
      const allowed = s.pointsAgainst != null ? ` | against:${s.pointsAgainst}` : '';
      const diff =
        s.pointDifferential != null
          ? ` | diff:${s.pointDifferential > 0 ? '+' : ''}${s.pointDifferential}`
          : '';
      const clincher = s.clincher != null ? ` | clincher:${s.clincher}` : '';

      lines.push(
        inline`${s.rank ?? 'Unknown'}. **${s.team.abbreviation}** (${s.team.name}) [${s.team.id}] — ${record}${group}${pct}${streak}${gb}${divRank}${played}${scored}${allowed}${diff}${clincher}`,
      );
    }

    return [{ type: 'text' as const, text: lines.join('\n') }];
  },
});
