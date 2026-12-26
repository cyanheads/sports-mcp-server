/**
 * @fileoverview Team discovery through provider normalization and both MCP surfaces.
 * @module tests/tools/team-discovery.test
 */
import { createMockContext, runToolContract } from '@cyanheads/mcp-ts-core/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { sportsFindTeam } from '@/mcp-server/tools/definitions/sports-find-team.tool.js';
import { sportsGetSchedule } from '@/mcp-server/tools/definitions/sports-get-schedule.tool.js';
import { sportsGetTeam } from '@/mcp-server/tools/definitions/sports-get-team.tool.js';
import * as espn from '@/services/espn/espn-service.js';
import * as mlb from '@/services/mlb/mlb-service.js';
import * as tsdb from '@/services/thesportsdb/thesportsdb-service.js';

const arsenal = {
  strTeam: 'Arsenal',
  idTeam: '133604',
  strLeague: 'English Premier League',
  strStadium: 'Emirates Stadium',
  strBadge: 'https://example.com/badge.png',
};

const routes = new Map([
  ['eng.1', ['359', 'Arsenal']],
  ['uefa.champions', ['359', 'Arsenal']],
  ['usa.1', ['9726', 'Seattle Sounders FC']],
  ['nfl', ['1', 'Atlanta Falcons']],
  ['nba', ['1', 'Atlanta Hawks']],
  ['mens-college-basketball', ['2250', 'Gonzaga Bulldogs']],
]);

const calls: string[] = [];
function install(
  teams: unknown[] | Record<string, unknown>,
  override?: (league: string, signal: AbortSignal) => Response | Promise<Response> | undefined,
) {
  vi.stubGlobal('fetch', async (input: URL | string, { signal }: RequestInit) => {
    const url = new URL(String(input));
    if (url.hostname === 'www.thesportsdb.com')
      return Response.json(Array.isArray(teams) ? { teams } : teams);
    const league =
      url.hostname === 'statsapi.mlb.com' ? 'statsapi' : url.pathname.split('/').at(-2)!;
    calls.push(league);
    const replacement = override?.(league, signal!);
    if (replacement) return replacement;
    if (league === 'statsapi')
      return Response.json({ teams: [{ id: 137, name: 'San Francisco Giants' }] });
    const [id, displayName] = routes.get(league) ?? ['9', 'Other'];
    return Response.json({ sports: [{ leagues: [{ teams: [{ team: { id, displayName } }] }] }] });
  });
}

beforeEach(() => {
  calls.length = 0;
  vi.spyOn(espn, 'getEspnService').mockReturnValue(new espn.EspnService());
  vi.spyOn(mlb, 'getMlbService').mockReturnValue(new mlb.MlbService());
  vi.spyOn(tsdb, 'getTheSportsDbService').mockReturnValue(new tsdb.TheSportsDbService());
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('team discovery', () => {
  it.each([
    ['CHW', 'espn:4', '4', 145, 'Rate Field'],
    [' cws ', 'mlb:145', '4', 145, 'Rate Field'],
    ['ARI', 'espn:29', '29', 109, 'Chase Field'],
    ['AZ', 'mlb:109', '29', 109, 'Chase Field'],
    ['D-backs', 'mlb:109', '29', 109, 'Chase Field'],
    ['Diamondbacks', 'espn:29', '29', 109, 'Chase Field'],
  ])(
    'joins MLB aliases without changing the primary match for %s',
    async (query, id, espnId, mlbId, venueName) => {
      const chicago = 'Chicago White Sox';
      const arizona = 'Arizona Diamondbacks';
      install({ teams: null }, (league) => {
        if (league === 'mlb') {
          const teams = [
            { team: { id: '4', displayName: chicago, abbreviation: 'CHW' } },
            { team: { id: '29', displayName: arizona, abbreviation: 'ARI' } },
          ];
          return Response.json({ sports: [{ leagues: [{ teams }] }] });
        }
        if (league === 'statsapi')
          return Response.json({
            teams: [
              { id: 145, name: chicago, abbreviation: 'CWS', venue: { name: 'Rate Field' } },
              {
                id: 109,
                name: arizona,
                abbreviation: 'AZ',
                teamName: 'D-backs',
                venue: { name: 'Chase Field' },
              },
            ],
          });
        return;
      });
      for (const league of [undefined, 'mlb']) {
        const result = await runToolContract(sportsFindTeam, { query, league });
        expect(result.structuredContent).toMatchObject({
          teams: [{ id, leagueKey: 'mlb', espnId, mlbId, venueName }],
          totalFound: 1,
        });
        expect(JSON.stringify(result.content)).toContain(`ESPN: ${espnId} | MLB: ${mlbId}`);
        expect(JSON.stringify(result.content)).toContain(venueName);
      }
    },
  );
  it('keeps distinct IDs when even the exact selectors collide', async () => {
    const displayName = 'Roosevelt Lakers';
    const abbreviation = 'RSVT';
    const teams = ['599', '127991'].map((id) => ({ team: { id, displayName, abbreviation } }));
    install([], () => Response.json({ sports: [{ leagues: [{ teams }] }] }));
    for (const query of [displayName, abbreviation]) {
      const league = 'ncaaf';
      const found = await runToolContract(sportsFindTeam, { query, league });
      expect(found.structuredContent).toMatchObject({
        teams: [{ espnId: '599' }, { espnId: '127991' }],
        totalFound: 2,
      });
      for (const tool of [sportsGetTeam, sportsGetSchedule]) {
        const result = await runToolContract(tool, { league, team_name: query });
        expect(result.structuredContent).toMatchObject({
          error: {
            data: {
              reason: 'ambiguous_team',
              recovery: { hint: expect.stringContaining('cannot distinguish') },
            },
          },
        });
        for (const id of ['espn:599', 'espn:127991']) {
          expect(JSON.stringify(result.content)).toContain(id);
          expect(JSON.stringify(found.content)).toContain(id);
        }
      }
    }
  });
  it('does not assign the first of two conflicting ESPN IDs to a provider name', async () => {
    const teams = ['1', '2'].map((id) => ({ team: { id, displayName: 'Arsenal' } }));
    install([arsenal], () => Response.json({ sports: [{ leagues: [{ teams }] }] }));
    const result = await runToolContract(sportsFindTeam, { query: 'Arsenal', league: 'epl' });
    expect(result.structuredContent).toMatchObject({
      teams: [{ tsdbId: '133604', espnId: null }, { espnId: '1' }, { espnId: '2' }],
    });
  });
  it.each([400, 422])(
    'isolates a fixed ESPN route returning %i only during unscoped discovery',
    async (status) => {
      install([arsenal], (league) =>
        league === 'eng.1' ? new Response('private provider body', { status }) : undefined,
      );
      const unscoped = await runToolContract(sportsFindTeam, { query: 'Arsenal' });
      expect(unscoped.structuredContent).toMatchObject({
        teams: [
          { leagueKey: 'epl', tsdbId: '133604' },
          { leagueKey: 'ucl', espnId: '359' },
        ],
        unavailableSources: [{ source: 'espn', recovery: expect.stringContaining('epl') }],
      });
      expect(JSON.stringify(unscoped.content)).toContain('epl');
      expect(JSON.stringify(unscoped)).not.toContain('private provider body');
      const scoped = await runToolContract(sportsFindTeam, { query: 'Arsenal', league: 'epl' });
      expect(scoped.isError).toBe(true);
    },
  );
  it('accepts the query limit and rejects longer names and provider slugs', () => {
    expect(sportsFindTeam.input.safeParse({ query: 'x'.repeat(200) }).success).toBe(true);
    expect(sportsFindTeam.input.safeParse({ query: 'x'.repeat(201) }).success).toBe(false);
    expect(sportsFindTeam.input.safeParse({ query: 'Sounders', league: 'usa.1' }).success).toBe(
      false,
    );
  });
  it('keeps the successful league when other inventories are unavailable', async () => {
    install([], (league) => (league === 'nba' ? undefined : Response.json({})));
    const result = await runToolContract(sportsFindTeam, { query: 'Atlanta' });
    expect(result.structuredContent).toMatchObject({
      teams: [{ leagueKey: 'nba', displayName: 'Atlanta Hawks' }],
      unavailableSources: [
        { source: 'espn', recovery: expect.stringContaining('nfl') },
        { source: 'mlbstats', recovery: expect.stringContaining('mlb') },
      ],
    });
    expect(JSON.stringify(result.content)).toContain('nfl');
    expect(JSON.stringify(result.content)).toContain('MLB StatsAPI');
  });
  it('searches all professional leagues and scopes ESPN IDs to their route', async () => {
    install([]);
    const result = await runToolContract(sportsFindTeam, { query: 'Atlanta' });
    expect(calls.sort()).toEqual([
      'eng.1',
      'esp.1',
      'fra.1',
      'ger.1',
      'ita.1',
      'mlb',
      'nba',
      'nfl',
      'nhl',
      'statsapi',
      'uefa.champions',
      'usa.1',
    ]);
    expect(result.structuredContent).toMatchObject({
      teams: [
        { displayName: 'Atlanta Falcons', espnId: '1', leagueKey: 'nfl' },
        { displayName: 'Atlanta Hawks', espnId: '1', leagueKey: 'nba' },
      ],
    });
    for (const key of ['nba', 'nfl'])
      expect(JSON.stringify(result.content)).toContain(`leagueKey: ${key}`);
  });
  it('keeps both routes for the same club while preserving the domestic badge and venue', async () => {
    install([arsenal]);
    const result = await runToolContract(sportsFindTeam, { query: 'Arsenal' });
    expect(result.structuredContent).toMatchObject({
      teams: [
        {
          leagueKey: 'epl',
          tsdbId: '133604',
          espnId: '359',
          venueName: 'Emirates Stadium',
          logoUrl: arsenal.strBadge,
        },
        { leagueKey: 'ucl', espnId: '359', tsdbId: null, league: 'uefa.champions' },
      ],
    });
    expect(JSON.stringify(result.content)).toContain('leagueKey: ucl');
  });
  it('keeps college inventories scoped and labels the provider route', async () => {
    install([]);
    const result = await runToolContract(sportsFindTeam, { query: 'Gonzaga', league: 'ncaab' });
    expect(calls).toEqual(['mens-college-basketball']);
    expect(result.structuredContent).toMatchObject({
      teams: [{ leagueKey: 'ncaab', league: 'mens-college-basketball' }],
    });
    expect(JSON.stringify(result.content)).toContain('leagueKey: ncaab');
  });
  it('keeps a TSDB lower division unknown even with the same ID as an MLS team', async () => {
    install([
      { strTeam: 'Tacoma Defiance', idTeam: '138866', strLeague: 'MLS Next Pro', idESPN: '9726' },
    ]);
    const scoped = await runToolContract(sportsFindTeam, { query: 'Sounders', league: 'mls' });
    expect(scoped.structuredContent).toMatchObject({
      teams: [{ leagueKey: 'mls', league: 'usa.1', displayName: 'Seattle Sounders FC' }],
    });
    expect(JSON.stringify(scoped.content)).not.toContain('Tacoma');
    const all = await runToolContract(sportsFindTeam, { query: 'Sounders' });
    expect(all.structuredContent).toMatchObject({
      teams: [{ leagueKey: null, league: 'MLS Next Pro' }, { leagueKey: 'mls' }],
    });
    expect(JSON.stringify(all.content)).toContain('leagueKey: unknown');
  });
  it.each([
    'epl English Premier League',
    'English Premier League (EPL)',
    'eng.1 / English Premier League',
    'Eng 1',
  ])('accepts exact same-route labels %s', async (strLeague) => {
    install([{ ...arsenal, strLeague }]);
    const result = await runToolContract(sportsFindTeam, { query: 'Arsenal', league: 'epl' });
    expect(result.structuredContent).toMatchObject({
      teams: [{ leagueKey: 'epl', tsdbId: '133604', league: strLeague }],
    });
    expect(JSON.stringify(result.content)).toContain('leagueKey: epl');
  });
  it('bounds hung inventories together and reports skipped leagues with successful results', async () => {
    vi.useFakeTimers();
    install([arsenal], (league, signal) =>
      league === 'statsapi'
        ? undefined
        : new Promise<Response>((_, reject) =>
            signal.addEventListener('abort', () => reject(signal.reason), { once: true }),
          ),
    );
    const pending = runToolContract(sportsFindTeam, { query: 'Arsenal' });
    await vi.advanceTimersByTimeAsync(5000);
    const result = await pending;
    expect(calls).toHaveLength(5);
    expect(result.structuredContent).toMatchObject({
      totalFound: 1,
      unavailableSources: [{ source: 'espn', recovery: expect.stringContaining('ucl') }],
    });
    expect(JSON.stringify(result.content)).toContain('nfl');
  });
  it('stops dispatching new leagues when the caller cancels', async () => {
    const caller = new AbortController();
    install([arsenal], (league) => {
      if (league === 'nfl') caller.abort();
      return;
    });
    await expect(
      sportsFindTeam.handler(
        { query: 'Arsenal' },
        createMockContext({ signal: caller.signal, errors: sportsFindTeam.errors }),
      ),
    ).rejects.toBeDefined();
    expect(calls).not.toContain('uefa.champions');
  });
  it('names failed leagues on both surfaces when no source can establish absence', async () => {
    install([], (league) => (league === 'nba' ? Response.json({}) : undefined));
    const result = await runToolContract(sportsFindTeam, { query: 'Lakers' });
    expect(result.structuredContent).toMatchObject({
      error: {
        data: { reason: 'sources_unavailable', recovery: { hint: expect.stringContaining('nba') } },
      },
    });
    expect(JSON.stringify(result.content)).toContain('nba');
  });
  it.each([
    ['nba', {}],
    ['nba', { sports: [{ leagues: [{ teams: [{ team: { displayName: 'Missing ID' } }] }] }] }],
    ['statsapi', {}],
    ['statsapi', { teams: [{ name: 'Missing ID' }] }],
  ])('discloses a malformed %s inventory (%j)', async (provider, body) => {
    install([{ ...arsenal, strLeague: provider === 'nba' ? 'NBA' : 'MLB' }], (league) =>
      league === provider ? Response.json(body) : undefined,
    );
    const result = await runToolContract(sportsFindTeam, {
      query: 'Arsenal',
      league: provider === 'nba' ? 'nba' : 'mlb',
    });
    expect(result.structuredContent).toMatchObject({
      unavailableSources: [{ source: provider === 'nba' ? 'espn' : 'mlbstats' }],
      totalFound: 1,
    });
    expect(JSON.stringify(result.content)).toContain('team_list: unavailable');
  });
  it.each([{}, { teams: 'error' }, { teams: [{ strTeam: 'Missing ID' }] }])(
    'reports a malformed TheSportsDB result %j without losing other providers',
    async (body) => {
      install(body);
      const result = await runToolContract(sportsFindTeam, { query: 'Atlanta' });
      expect(result.structuredContent).toMatchObject({
        totalFound: 2,
        notice: expect.stringContaining('TheSportsDB unavailable'),
      });
      expect(JSON.stringify(result.content)).toContain('TheSportsDB unavailable');
    },
  );
  it('treats valid empty inventories as no match', async () => {
    install({ teams: null }, (league) =>
      Response.json(
        league === 'statsapi' ? { teams: [] } : { sports: [{ leagues: [{ teams: [] }] }] },
      ),
    );
    const result = await runToolContract(sportsFindTeam, { query: 'Arsenal', league: 'mlb' });
    expect(result.structuredContent).toMatchObject({
      error: {
        data: { reason: 'no_match', recovery: { hint: expect.stringContaining('shorter') } },
      },
    });
    expect(JSON.stringify(result.content)).toContain('shorter');
  });
  it('keeps the provider label, badge and venue when merging the ESPN ID', async () => {
    install([arsenal]);
    const result = await runToolContract(sportsFindTeam, { query: 'Arsenal', league: 'epl' });
    expect(calls).toEqual(['eng.1']);
    expect(result.structuredContent).toMatchObject({
      teams: [
        {
          league: 'English Premier League',
          espnId: '359',
          tsdbId: '133604',
          venueName: 'Emirates Stadium',
          logoUrl: arsenal.strBadge,
        },
      ],
    });
    expect(JSON.stringify(result.content)).toContain('Emirates Stadium');
    expect(JSON.stringify(result.content)).toContain(arsenal.strBadge);
  });
});
