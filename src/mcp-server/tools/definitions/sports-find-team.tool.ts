/**
 * @fileoverview sports_find_team tool — resolve a team name to canonical record and source IDs.
 * @module mcp-server/tools/definitions/sports-find-team.tool
 */

import { tool, z } from '@cyanheads/mcp-ts-core';
import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { markdownImage } from '@cyanheads/mcp-ts-core/utils';
import { getServerConfig, THE_SPORTS_DB_PUBLIC_KEY } from '@/config/server-config.js';
import { UnavailableSources } from '@/services/provider-errors.js';
import { searchTeams } from '@/services/team-search.js';
import { SUPPORTED_LEAGUES } from '@/services/types.js';
import { inline } from '../formatting.js';

const LEAGUE_ENUM = z.enum(SUPPORTED_LEAGUES);

export const sportsFindTeam = tool('sports_find_team', {
  description:
    'Find teams by name, partial name or abbreviation. Returns full names, league labels, provider IDs and available logos and venues. Without a league, search TheSportsDB, MLB StatsAPI and supported professional ESPN leagues. Specify ncaaf or ncaab for ESPN college teams. Use a non-null leagueKey and a unique displayName with sports_get_team.',

  annotations: { readOnlyHint: true, openWorldHint: true },

  input: z.object({
    query: z
      .string()
      .regex(/\S/, 'Team name must contain at least one non-whitespace character.')
      .max(200, 'Team name must be 200 characters or fewer.')
      .describe(
        'Team name or partial name to search for, e.g. "Mariners", "Manchester United", "Seattle Seahawks".',
      ),
    league: LEAGUE_ENUM.optional().describe(
      'Narrow search to a specific league. Optional but recommended for faster results.',
    ),
  }),

  output: z.object({
    teams: z
      .array(
        z
          .object({
            id: z.string().describe('Primary source-prefixed ID for this record.'),
            espnId: z.string().nullable().describe('ESPN numeric team ID, or null if unavailable.'),
            mlbId: z.number().nullable().describe('MLB StatsAPI team ID, or null if unavailable.'),
            tsdbId: z.string().nullable().describe('TheSportsDB team ID, or null if unavailable.'),
            name: z.string().describe('Team name (e.g. "Seahawks").'),
            abbreviation: z.string().describe('Team abbreviation.'),
            location: z.string().describe('Team city or location.'),
            displayName: z.string().describe('Full display name (e.g. "Seattle Seahawks").'),
            league: z.string().describe('Original provider league label.'),
            leagueKey: LEAGUE_ENUM.nullable().describe(
              'Supported league for follow-up calls, or null when the provider league is unmapped or the team did not match the follow-up league inventory.',
            ),
            logoUrl: z
              .string()
              .nullable()
              .describe('Team logo or badge URL, or null if unavailable.'),
            venueName: z.string().nullable().describe('Home venue name, or null if unavailable.'),
            source: z
              .enum(['espn', 'mlbstats', 'thesportsdb'])
              .describe('Data source that provided this team record.'),
          })
          .describe('A matched team record.'),
      )
      .describe('Matching teams found across sources.'),
    query: z.string().describe('The search query used.'),
    totalFound: z
      .number()
      .describe(
        'Number of matching records returned after deduplication, not a total of all available matches.',
      ),
  }),

  enrichment: {
    unavailableSources: UnavailableSources,
    notice: z
      .string()
      .optional()
      .describe('Availability or free-key coverage guidance for TheSportsDB team search.'),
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
      reason: 'sources_unavailable',
      code: JsonRpcErrorCode.ServiceUnavailable,
      when: 'No matches were returned and an optional provider lookup failed, so absence cannot be established.',
      recovery: 'Retry the same search later when the unavailable provider can contribute.',
    },
    {
      reason: 'no_match',
      code: JsonRpcErrorCode.NotFound,
      when: 'No team matched the query across any source.',
      recovery: 'Try a shorter or different name, or omit the league filter to broaden the search.',
    },
  ],

  async handler(input, ctx) {
    ctx.log.info('Finding team', { query: input.query, league: input.league });
    const {
      results: deduped,
      tsdbContributed,
      tsdbUnavailable,
      unavailableSources,
    } = await searchTeams(input.query, input.league, ctx);
    const notice = 'TheSportsDB unavailable. Retry later for TheSportsDB results.';
    if (deduped.length === 0) {
      if (unavailableSources.length || tsdbUnavailable)
        throw ctx.fail(
          'sources_unavailable',
          'No matches returned while optional sources were unavailable.',
          {
            unavailableSources,
            recovery: {
              hint: [
                ...unavailableSources.map((s) => s.recovery),
                ...(tsdbUnavailable ? [notice] : []),
              ].join(' '),
            },
          },
        );
      throw ctx.fail('no_match', `No team found matching "${input.query}".`, {
        ...ctx.recoveryFor('no_match'),
      });
    }

    if (unavailableSources.length) ctx.enrich({ unavailableSources });
    if (tsdbUnavailable) ctx.enrich.notice(notice);
    if (tsdbContributed && getServerConfig().theSportsDbApiKey === THE_SPORTS_DB_PUBLIC_KEY) {
      ctx.enrich.notice(
        'TheSportsDB free-key search contributions may be incomplete (one-record limit). Try a fuller name or a premium key.',
      );
    }

    return {
      teams: deduped.map((t) => ({
        id: t.id,
        espnId: t.espnId,
        mlbId: t.mlbId,
        tsdbId: t.tsdbId,
        name: t.name,
        abbreviation: t.abbreviation,
        location: t.location,
        displayName: t.displayName,
        league: t.league,
        leagueKey: t.leagueKey,
        logoUrl: t.logoUrl,
        venueName: t.venueName,
        source: t.source,
      })),
      query: input.query,
      totalFound: deduped.length,
    };
  },

  format: (result) => {
    const lines: string[] = [
      inline`**Team Search: "${result.query}"** — ${result.totalFound} result(s)\n`,
    ];

    for (const t of result.teams) {
      lines.push(inline`### ${t.displayName} (${t.name})`);
      lines.push(
        inline`League: ${t.league} | leagueKey: ${t.leagueKey ?? 'unknown'} | Abbreviation: ${t.abbreviation}`,
      );
      lines.push(inline`Location: ${t.location} | Venue: ${t.venueName ?? 'N/A'}`);
      lines.push(
        inline`IDs — Primary: ${t.id} | ESPN: ${t.espnId ?? 'N/A'} | MLB: ${t.mlbId ?? 'N/A'} | TSDB: ${t.tsdbId ?? 'N/A'}`,
      );
      if (t.logoUrl) lines.push(`Logo: ${markdownImage(t.displayName, t.logoUrl)}`);
      lines.push(inline`Source: ${t.source}`);
    }

    return [{ type: 'text' as const, text: lines.join('\n') }];
  },
});
