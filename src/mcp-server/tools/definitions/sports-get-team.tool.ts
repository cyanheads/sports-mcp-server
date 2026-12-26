/**
 * @fileoverview sports_get_team tool — team detail with roster, recent results, and next fixtures.
 * @module mcp-server/tools/definitions/sports-get-team.tool
 */

import { tool, z } from '@cyanheads/mcp-ts-core';
import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { markdownImage } from '@cyanheads/mcp-ts-core/utils';
import { getEspnService } from '@/services/espn/espn-service.js';
import { getMlbService } from '@/services/mlb/mlb-service.js';
import { ambiguityDetails, teamCandidates } from '@/services/team-resolver.js';
import { LEAGUE_ROUTES, type NormalizedGame } from '@/services/types.js';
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

function teamGames(games: NormalizedGame[], nowMs: number) {
  const recentResults = games
    .filter((game) => game.status === 'final')
    .sort((a, b) => Date.parse(b.startTimeUtc) - Date.parse(a.startTimeUtc))
    .slice(0, 5);
  const upcomingFixtures = games
    .filter((game) => game.status === 'scheduled' && Date.parse(game.startTimeUtc) >= nowMs)
    .sort((a, b) => Date.parse(a.startTimeUtc) - Date.parse(b.startTimeUtc))
    .slice(0, 3);
  return { recentResults, upcomingFixtures };
}

export const sportsGetTeam = tool('sports_get_team', {
  description:
    'Team metadata, venue, active roster, latest five finals and next three scheduled fixtures. ESPN supplies current record splits and standing text when available. The standing may refer to another competition. ESPN games span current-season phases and soccer results/fixtures. MLB covers regular season and postseason, checking the previous or next year only for missing results or fixtures. NCAAB is men’s Division I. College football uses ESPN’s team inventory.',

  annotations: { readOnlyHint: true, openWorldHint: true },

  input: z.object({
    league: LEAGUE_ENUM.describe(
      'League identifier. Supported: nfl, nba, mlb, nhl, epl, mls, laliga, bundesliga, seriea, ligue1, ucl, ncaaf, ncaab.',
    ),
    team_name: z
      .string()
      .regex(/\S/, 'Team name must contain at least one non-whitespace character.')
      .max(200, 'Team name must be 200 characters or fewer.')
      .describe(
        'Exact full name or abbreviation takes precedence; a partial name or location must identify one team.',
      ),
  }),

  output: z.object({
    team: z
      .object({
        id: z.string().describe('Primary source-prefixed team ID, e.g. espn:26 or mlb:136.'),
        espnId: z.string().nullable().describe('ESPN numeric team ID, or null if not in ESPN.'),
        mlbId: z.number().nullable().describe('MLB StatsAPI team ID, or null if not an MLB team.'),
        tsdbId: z.string().nullable().describe('TheSportsDB team ID, or null if not found.'),
        name: z.string().describe('Team short name, e.g. "Seahawks".'),
        abbreviation: z.string().describe('Team abbreviation, e.g. "SEA".'),
        location: z.string().describe('Team city or region, e.g. "Seattle".'),
        displayName: z.string().describe('Full display name, e.g. "Seattle Seahawks".'),
        league: z.string().describe('League this team plays in, e.g. "nfl".'),
        record: z
          .object({
            overall: z
              .string()
              .nullable()
              .describe(
                'ESPN total record as published (W-L-OTL for NHL when item stats are present), or null.',
              ),
            home: z
              .string()
              .nullable()
              .describe(
                'ESPN home record as published (W-L-OTL for NHL when item stats are present), or null.',
              ),
            road: z
              .string()
              .nullable()
              .describe(
                'ESPN road record as published (W-L-OTL for NHL when item stats are present), or null.',
              ),
          })
          .nullable()
          .describe(
            'Current ESPN record (W-L-OTL for NHL from item stats when present, falling back to published summary), null for MLB or when no split is available.',
          ),
        standingSummary: z
          .string()
          .nullable()
          .describe(
            'ESPN standing text, possibly for another competition. Null for MLB or when unavailable.',
          ),
        logoUrl: z.string().nullable().describe('Team logo or badge URL, or null if unavailable.'),
        venueName: z
          .string()
          .nullable()
          .describe('Home venue or stadium name, or null if unavailable.'),
        source: z
          .enum(['espn', 'mlbstats', 'thesportsdb'])
          .describe('Data source that provided this team record.'),
      })
      .describe('Team metadata.'),
    roster: z
      .array(
        z
          .object({
            name: z.string().describe('Player full name.'),
            position: z.string().describe('Player position.'),
            jersey: z.string().nullable().describe('Jersey number, or null if unavailable.'),
          })
          .describe('A roster player entry.'),
      )
      .describe('Active roster.'),
    recentResults: z
      .array(
        z
          .object({
            id: z
              .string()
              .describe(
                'Source-prefixed game ID, e.g. espn:401872656. Pass with this league to sports_get_game.',
              ),
            shortName: z.string().describe('Short matchup string, e.g. "SEA @ DAL".'),
            status: z
              .enum(['scheduled', 'in-progress', 'final', 'postponed', 'cancelled'])
              .describe('Game status.'),
            statusDetail: z
              .string()
              .nullable()
              .describe('Provider status detail, null if unavailable.'),
            homeTeam: z
              .object({
                id: z.string().describe('Source-prefixed team ID.'),
                name: z.string().describe('Full team name.'),
                abbreviation: z.string().describe('Team abbreviation, e.g. "SEA".'),
                score: z.string().nullable().describe('Final score, null if not played yet.'),
              })
              .describe('Home team and score.'),
            awayTeam: z
              .object({
                id: z.string().describe('Source-prefixed team ID.'),
                name: z.string().describe('Full team name.'),
                abbreviation: z.string().describe('Team abbreviation, e.g. "DAL".'),
                score: z.string().nullable().describe('Final score, null if not played yet.'),
              })
              .describe('Away team and score.'),
            startTimeUtc: z.string().describe('Game start time in UTC ISO 8601.'),
            source: z
              .enum(['espn', 'mlbstats'])
              .describe('Data source that provided this game record.'),
          })
          .describe('A recent completed game result.'),
      )
      .describe('Last up to 5 completed games for this team.'),
    upcomingFixtures: z
      .array(
        z
          .object({
            id: z
              .string()
              .describe(
                'Source-prefixed game ID, e.g. espn:401872656. Pass with this league to sports_get_game.',
              ),
            shortName: z.string().describe('Short matchup string, e.g. "SEA @ DAL".'),
            status: z
              .enum(['scheduled', 'in-progress', 'final', 'postponed', 'cancelled'])
              .describe('Game status.'),
            statusDetail: z
              .string()
              .nullable()
              .describe('Provider status detail, null if unavailable.'),
            homeTeam: z
              .object({
                id: z.string().describe('Source-prefixed team ID.'),
                name: z.string().describe('Full team name.'),
                abbreviation: z.string().describe('Team abbreviation, e.g. "SEA".'),
                score: z
                  .string()
                  .nullable()
                  .describe('Score if the game is in progress, otherwise null.'),
              })
              .describe('Home team.'),
            awayTeam: z
              .object({
                id: z.string().describe('Source-prefixed team ID.'),
                name: z.string().describe('Full team name.'),
                abbreviation: z.string().describe('Team abbreviation, e.g. "DAL".'),
                score: z
                  .string()
                  .nullable()
                  .describe('Score if the game is in progress, otherwise null.'),
              })
              .describe('Away team.'),
            startTimeUtc: z.string().describe('Game start time in UTC ISO 8601.'),
            source: z
              .enum(['espn', 'mlbstats'])
              .describe('Data source that provided this game record.'),
          })
          .describe('An upcoming scheduled game.'),
      )
      .describe('Next up to 3 upcoming scheduled games for this team.'),
  }),

  enrichment: {
    scope: z
      .string()
      .optional()
      .describe('MLB seasons checked, including empty and unavailable seasons.'),
    unavailableSeasons: z
      .array(z.number())
      .optional()
      .describe('MLB seasons that could not be checked. Retry later for complete results.'),
  },

  enrichmentTrailer: {
    unavailableSeasons: {
      render: (years) => (years ? `**unavailableSeasons:** ${years.join(', ')}` : ''),
    },
  },

  errors: [
    {
      reason: 'ambiguous_team',
      code: JsonRpcErrorCode.ValidationError,
      when: 'The team selector matches more than one canonical team.',
      recovery: 'Choose a unique full name or abbreviation if the supplied candidates have one.',
    },
    {
      reason: 'team_not_found',
      code: JsonRpcErrorCode.NotFound,
      when: 'No team matched the provided team_name in the specified league.',
      recovery: 'Use sports_find_team to resolve the team name to a canonical record first.',
    },
  ],

  async handler(input, ctx) {
    // biome-ignore lint/style/noNonNullAssertion: Zod enum guarantees input.league is always a key in LEAGUE_ROUTES
    const route = LEAGUE_ROUTES[input.league]!;
    ctx.log.info('Fetching team detail', { league: input.league, team: input.team_name });
    const startedAtMs = Date.now();

    if (route.mlbLeagueId) {
      const service = getMlbService();
      const teams = await service.getTeams(null, ctx);
      const candidates = teamCandidates(teams, input.team_name);
      if (candidates.length > 1)
        throw ctx.fail(
          'ambiguous_team',
          `Team selector "${input.team_name}" is ambiguous.`,
          ambiguityDetails(candidates),
        );
      const team = candidates[0];
      if (!team?.mlbId)
        throw ctx.fail('team_not_found', `No MLB team matching "${input.team_name}".`);

      const [rosterRaw, { games, ...coverage }] = await Promise.all([
        service.getTeamRoster(team.mlbId, null, ctx, startedAtMs),
        service.getTeamSeasonSchedule(team.mlbId, ctx, startedAtMs),
      ]);
      ctx.enrich(coverage);
      return {
        team: { ...team, record: null, standingSummary: null },
        roster: rosterRaw.map((p) => ({
          name: p.name,
          position: p.position,
          jersey: p.jerseyNumber,
        })),
        ...teamGames(games, startedAtMs),
      };
    }

    // ESPN path
    const espn = getEspnService();
    const espnTeams = await espn.getTeams(route.espnSport, route.espnLeague, ctx);
    const candidates = teamCandidates(espnTeams, input.team_name);
    if (candidates.length > 1)
      throw ctx.fail(
        'ambiguous_team',
        `Team selector "${input.team_name}" is ambiguous.`,
        ambiguityDetails(candidates),
      );
    const team = candidates[0];
    if (!team)
      throw ctx.fail('team_not_found', `No team matching "${input.team_name}" in ${input.league}.`);

    const teamId = team.espnId ?? team.id.replace('espn:', '');

    const [detailResult, roster, allGames] = await Promise.all([
      espn.getTeamDetail(route.espnSport, route.espnLeague, teamId, ctx),
      espn.getTeamRoster(route.espnSport, route.espnLeague, teamId, ctx),
      espn.getTeamSchedule(route.espnSport, route.espnLeague, teamId, null, ctx),
    ]);

    const teamDetail = detailResult ?? { ...team, record: null, standingSummary: null };

    return { team: teamDetail, roster, ...teamGames(allGames, Date.now()) };
  },

  format: (result) => {
    const t = result.team;
    const lines: string[] = [
      inline`# ${t.displayName} (${t.name})`,
      inline`**Abbrev:** ${t.abbreviation} | **Location:** ${t.location} | **League:** ${t.league}`,
      inline`**Venue:** ${t.venueName ?? 'N/A'} | **Source:** ${t.source}`,
      t.record
        ? inline`**Record:** Overall ${t.record.overall ?? 'N/A'} | Home ${t.record.home ?? 'N/A'} | Road ${t.record.road ?? 'N/A'}`
        : '**Record:** N/A',
      inline`**Standing:** ${t.standingSummary ?? 'N/A'}`,
      inline`**IDs:** primary=${t.id} espn=${t.espnId ?? 'N/A'} mlb=${t.mlbId ?? 'N/A'} tsdb=${t.tsdbId ?? 'N/A'}`,
      t.logoUrl ? `**Logo:** ${markdownImage(t.displayName, t.logoUrl)}` : '',
      '',
      `## Roster (${result.roster.length} players)`,
    ];

    for (const p of result.roster) {
      lines.push(inline`- ${p.jersey ? `#${p.jersey} ` : ''}**${p.name}** (${p.position})`);
    }

    for (const [heading, games, empty] of [
      ['## Last 5 Results', result.recentResults, '_No finals in the games returned._'],
      [
        '## Upcoming Fixtures',
        result.upcomingFixtures,
        '_No future fixtures in the games returned._',
      ],
    ] as const) {
      lines.push(heading);
      if (!games.length) lines.push(empty);
      for (const g of games) {
        const detail = g.statusDetail == null ? '' : ` | Status detail: ${g.statusDetail}`;
        lines.push(
          inline`**${g.shortName}** [${g.id}] — ${g.status}${detail} | Start: ${g.startTimeUtc}`,
        );
        lines.push(
          inline`  Away: ${g.awayTeam.name} (${g.awayTeam.abbreviation}) [${g.awayTeam.id}] ${g.awayTeam.score ?? '—'}`,
        );
        lines.push(
          inline`  Home: ${g.homeTeam.name} (${g.homeTeam.abbreviation}) [${g.homeTeam.id}] ${g.homeTeam.score ?? '—'}`,
        );
        lines.push(inline`  Source: ${g.source}`);
      }
    }

    return [{ type: 'text' as const, text: lines.filter(Boolean).join('\n') }];
  },
});
