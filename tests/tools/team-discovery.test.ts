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
const tsdbCalls: string[] = [];
function install(
  teams: unknown[] | Record<string, unknown>,
  override?: (league: string, signal: AbortSignal) => Response | Promise<Response> | undefined,
  tsdbOverride?: (url: URL, signal: AbortSignal) => Response | Promise<Response> | undefined,
) {
  vi.stubGlobal('fetch', async (input: URL | string, init?: RequestInit) => {
    const url = new URL(String(input));
    const signal = init?.signal;
    if (url.hostname === 'www.thesportsdb.com') {
      tsdbCalls.push(url.searchParams.get('t') ?? url.pathname);
      const tsdbResponse = tsdbOverride?.(url, signal!);
      if (tsdbResponse) return tsdbResponse;
      return Response.json(Array.isArray(teams) ? { teams } : teams);
    }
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
  tsdbCalls.length = 0;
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

  it.each([
    {
      query: 'Inter Milan',
      league: 'seriea' as const,
      espnSlug: 'ita.1',
      tsdbTeam: {
        idTeam: '133681',
        idESPN: '110',
        strTeam: 'Inter Milan',
        strTeamShort: 'INT',
        strTeamAlternate: 'Inter, Internazionale Milano, Internazionale',
        strLeague: 'Italian Serie A',
        strStadium: 'Stadio Giuseppe Meazza',
        strBadge: 'https://example.com/inter.png',
      },
      espnTeam: {
        id: '110',
        displayName: 'Internazionale',
        name: 'Internazionale',
        abbreviation: 'INT',
      },
      expectedDisplay: 'Internazionale',
      expectedAbbr: 'INT',
    },
    {
      query: 'Athletic Bilbao',
      league: 'laliga' as const,
      espnSlug: 'esp.1',
      tsdbTeam: {
        idTeam: '133727',
        idESPN: '93',
        strTeam: 'Athletic Bilbao',
        strTeamShort: 'ATH',
        strTeamAlternate: 'Ath Bilbao, Athletic Club',
        strLeague: 'Spanish La Liga',
        strStadium: 'San Mamés Barria',
        strBadge: 'https://example.com/athletic.png',
      },
      espnTeam: {
        id: '93',
        displayName: 'Athletic Club',
        name: 'Athletic Club',
        abbreviation: 'ATH',
      },
      expectedDisplay: 'Athletic Club',
      expectedAbbr: 'ATH',
    },
    {
      query: 'FC Koln',
      league: 'bundesliga' as const,
      espnSlug: 'ger.1',
      tsdbTeam: {
        idTeam: '133654',
        idESPN: '122',
        strTeam: 'Köln',
        strTeamShort: '',
        strTeamAlternate: '1. FC Köln, FC Koeln, Cologne',
        strLeague: 'German Bundesliga',
        strStadium: 'RheinEnergieStadion',
        strBadge: 'https://example.com/koln.png',
      },
      espnTeam: { id: '122', displayName: 'FC Cologne', name: 'FC Cologne', abbreviation: 'KOE' },
      expectedDisplay: 'FC Cologne',
      expectedAbbr: 'KOE',
    },
    {
      query: 'Rennes',
      league: 'ligue1' as const,
      espnSlug: 'fra.1',
      tsdbTeam: {
        idTeam: '133719',
        idESPN: '169',
        strTeam: 'Rennes',
        strTeamShort: 'REN',
        strTeamAlternate: 'Stade Rennais',
        strLeague: 'French Ligue 1',
        strStadium: 'Roazhon Park',
        strBadge: 'https://example.com/rennes.png',
      },
      espnTeam: {
        id: '169',
        displayName: 'Stade Rennais',
        name: 'Stade Rennais',
        abbreviation: 'REN',
      },
      expectedDisplay: 'Stade Rennais',
      expectedAbbr: 'REN',
    },
    {
      query: 'Los Angeles FC',
      league: 'mls' as const,
      espnSlug: 'usa.1',
      tsdbTeam: {
        idTeam: '136050',
        idESPN: '18966',
        strTeam: 'Los Angeles FC',
        strTeamShort: '',
        strTeamAlternate: 'LAFC',
        strLeague: 'American Major League Soccer',
        strStadium: 'BMO Stadium',
        strBadge: 'https://example.com/lafc.png',
      },
      espnTeam: { id: '18966', displayName: 'LAFC', name: 'LAFC', abbreviation: 'LAFC' },
      expectedDisplay: 'LAFC',
      expectedAbbr: 'LAFC',
    },
    {
      query: 'Borussia Monchengladbach',
      league: 'bundesliga' as const,
      espnSlug: 'ger.1',
      tsdbTeam: {
        idTeam: '134779',
        idESPN: '268',
        strTeam: 'Borussia Mönchengladbach',
        strTeamShort: '',
        strTeamAlternate: 'Mönchengladbach, Gladbach',
        strLeague: 'German Bundesliga',
        strStadium: 'Stadion im Borussia-Park',
        strBadge: 'https://example.com/bmg.png',
      },
      espnTeam: {
        id: '268',
        displayName: 'Borussia Mönchengladbach',
        name: 'Borussia Mönchengladbach',
        abbreviation: 'BMG',
      },
      expectedDisplay: 'Borussia Mönchengladbach',
      expectedAbbr: 'BMG',
    },
    {
      query: 'Mainz',
      league: 'bundesliga' as const,
      espnSlug: 'ger.1',
      tsdbTeam: {
        idTeam: '133665',
        idESPN: '2950',
        strTeam: 'Mainz',
        strTeamShort: '',
        strTeamAlternate: 'FSV Mainz 05, Mainz 05',
        strLeague: 'German Bundesliga',
        strStadium: 'MEWA ARENA',
        strBadge: 'https://example.com/mainz.png',
      },
      espnTeam: { id: '2950', displayName: 'Mainz', name: 'Mainz', abbreviation: 'M05' },
      expectedDisplay: 'Mainz',
      expectedAbbr: 'M05',
    },
  ])(
    'adopts ESPN displayName and blank abbreviations for $query while keeping TSDB metadata',
    async ({ query, league, espnSlug, tsdbTeam, espnTeam, expectedDisplay, expectedAbbr }) => {
      install([tsdbTeam], (slug) =>
        slug === espnSlug
          ? Response.json({ sports: [{ leagues: [{ teams: [{ team: espnTeam }] }] }] })
          : undefined,
      );
      const result = await runToolContract(sportsFindTeam, { query, league });
      expect(result.structuredContent).toMatchObject({
        teams: [
          {
            id: `tsdb:${tsdbTeam.idTeam}`,
            displayName: expectedDisplay,
            abbreviation: expectedAbbr,
            espnId: tsdbTeam.idESPN,
            tsdbId: tsdbTeam.idTeam,
            leagueKey: league,
            league: tsdbTeam.strLeague,
            venueName: tsdbTeam.strStadium,
            logoUrl: tsdbTeam.strBadge,
          },
        ],
        totalFound: 1,
      });
      const structured = result.structuredContent as { teams: Record<string, unknown>[] };
      const teamOut = structured.teams[0];
      expect(teamOut).not.toHaveProperty('alternateNames');
      const text = JSON.stringify(result.content);
      expect(text).toContain(expectedDisplay);
      expect(text).toContain(`Abbreviation: ${expectedAbbr}`);
      expect(text).toContain(tsdbTeam.strStadium);
    },
  );

  it('links Los Angeles Clippers to ESPN LA Clippers via unambiguous strTeamAlternate in scoped and unscoped searches', async () => {
    const clippersTsdb = {
      idTeam: '134866',
      idESPN: '0',
      strTeam: 'Los Angeles Clippers',
      strTeamAlternate: 'LA Clippers',
      strTeamShort: 'LAC',
      strLeague: 'NBA',
      strStadium: 'Intuit Dome',
      strBadge: 'https://example.com/clippers.png',
    };
    const clippersEspn = {
      id: '12',
      displayName: 'LA Clippers',
      name: 'Clippers',
      location: 'LA',
      abbreviation: 'LAC',
    };
    install([clippersTsdb], (slug) =>
      slug === 'nba'
        ? Response.json({ sports: [{ leagues: [{ teams: [{ team: clippersEspn }] }] }] })
        : undefined,
    );

    for (const league of [undefined, 'nba' as const]) {
      const result = await runToolContract(sportsFindTeam, {
        query: 'Los Angeles Clippers',
        ...(league ? { league } : {}),
      });
      expect(result.structuredContent).toMatchObject({
        teams: [
          {
            id: 'tsdb:134866',
            displayName: 'LA Clippers',
            espnId: '12',
            tsdbId: '134866',
            leagueKey: 'nba',
            venueName: 'Intuit Dome',
          },
        ],
        totalFound: 1,
      });
      expect(JSON.stringify(result.content)).toContain('LA Clippers');
      expect(JSON.stringify(result.content)).toContain('ESPN: 12 | MLB: N/A | TSDB: 134866');
    }
  });

  it('refuses ambiguous or conflicting-ID strTeamAlternate matches and nulls unverified leagueKey', async () => {
    install(
      [
        {
          idTeam: '2001',
          idESPN: '0',
          strTeam: 'Ambiguous Club',
          strTeamAlternate: 'Club Alpha, Club Beta',
          strLeague: 'English Premier League',
        },
        {
          idTeam: '2002',
          idESPN: '999',
          strTeam: 'Conflicting Club',
          strTeamAlternate: 'Club Alpha',
          strLeague: 'English Premier League',
        },
        {
          idTeam: '2003',
          idESPN: '380',
          strTeam: 'Relegated Club',
          strTeamAlternate: '',
          strLeague: 'English Premier League',
        },
      ],
      (slug) =>
        slug === 'eng.1'
          ? Response.json({
              sports: [
                {
                  leagues: [
                    {
                      teams: [
                        { team: { id: '10', displayName: 'Club Alpha', abbreviation: 'ALP' } },
                        { team: { id: '20', displayName: 'Club Beta', abbreviation: 'BET' } },
                      ],
                    },
                  ],
                },
              ],
            })
          : undefined,
    );

    const result = await runToolContract(sportsFindTeam, { query: 'Club', league: 'epl' });
    const structured = result.structuredContent as {
      teams: Array<{
        tsdbId: string | null;
        espnId: string | null;
        leagueKey: string | null;
      }>;
    };
    const teams = structured.teams;
    const byTsdb = new Map(teams.filter((t) => t.tsdbId).map((t) => [t.tsdbId, t]));
    expect(byTsdb.get('2001')).toMatchObject({ espnId: null, leagueKey: null });
    expect(byTsdb.get('2002')).toMatchObject({ espnId: '999', leagueKey: null });
    expect(byTsdb.get('2003')).toMatchObject({ espnId: '380', leagueKey: null });
    expect(teams.filter((t) => t.tsdbId === null)).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ espnId: '10', leagueKey: 'epl' }),
        expect.objectContaining({ espnId: '20', leagueKey: 'epl' }),
      ]),
    );
  });

  it.each([
    [
      '429 with Retry-After',
      () =>
        new Response('<!doctype html><html>rate limited</html>', {
          status: 429,
          headers: { 'Retry-After': '120' },
        }),
    ],
    ['429 without Retry-After', () => new Response('rate limited', { status: 429 })],
    ['503 service unavailable', () => new Response('unavailable', { status: 503 })],
    [
      'HTML 200 body',
      () => new Response('<!DOCTYPE html><html><body>blocked</body></html>', { status: 200 }),
    ],
    ['network error', () => Promise.reject(new TypeError('network down'))],
  ] as const)(
    'degrades scoped league searches on transient TSDB failure (%s) and reports sources_unavailable when empty',
    async (label, responder) => {
      vi.useFakeTimers();
      install(
        [],
        (slug) =>
          slug === 'nfl'
            ? Response.json({
                sports: [
                  {
                    leagues: [
                      {
                        teams: [
                          {
                            team: {
                              id: '26',
                              displayName: 'Seattle Seahawks',
                              name: 'Seahawks',
                              abbreviation: 'SEA',
                            },
                          },
                        ],
                      },
                    ],
                  },
                ],
              })
            : undefined,
        responder,
      );

      const foundPromise = runToolContract(sportsFindTeam, { query: 'Seahawks', league: 'nfl' });
      await vi.advanceTimersByTimeAsync(5_000);
      const found = await foundPromise;
      expect(found.isError, label).toBeUndefined();
      expect(found.structuredContent, label).toMatchObject({
        teams: [{ espnId: '26', displayName: 'Seattle Seahawks', leagueKey: 'nfl' }],
        notice: 'TheSportsDB unavailable. Retry later for TheSportsDB results.',
      });
      expect(JSON.stringify(found.content), label).toContain(
        'TheSportsDB unavailable. Retry later for TheSportsDB results.',
      );

      const missedPromise = runToolContract(sportsFindTeam, {
        query: 'Nonexistent',
        league: 'nfl',
      });
      await vi.advanceTimersByTimeAsync(5_000);
      const missed = await missedPromise;
      expect(missed.isError, label).toBe(true);
      expect(missed.structuredContent, label).toMatchObject({
        error: {
          data: {
            reason: 'sources_unavailable',
            recovery: { hint: expect.stringContaining('TheSportsDB') },
          },
        },
      });
    },
  );

  it('skips TheSportsDB completely for scoped ncaaf and ncaab searches', async () => {
    const tsdbBomb = vi.fn(() => new Response('rate limited', { status: 429 }));
    install(
      [],
      (slug) =>
        slug === 'college-football'
          ? Response.json({
              sports: [
                {
                  leagues: [
                    {
                      teams: [
                        {
                          team: {
                            id: '23',
                            displayName: 'San José State Spartans',
                            name: 'Spartans',
                            location: 'San José State',
                            abbreviation: 'SJSU',
                          },
                        },
                      ],
                    },
                  ],
                },
              ],
            })
          : undefined,
      tsdbBomb,
    );

    const ncaab = await runToolContract(sportsFindTeam, { query: 'Gonzaga', league: 'ncaab' });
    expect(ncaab.isError).toBeUndefined();
    expect(ncaab.structuredContent).toMatchObject({
      teams: [{ leagueKey: 'ncaab', displayName: 'Gonzaga Bulldogs' }],
    });
    expect(ncaab.structuredContent).not.toHaveProperty('notice');

    const ncaaf = await runToolContract(sportsFindTeam, {
      query: 'San Jose State',
      league: 'ncaaf',
    });
    expect(ncaaf.isError).toBeUndefined();
    expect(ncaaf.structuredContent).toMatchObject({
      teams: [{ leagueKey: 'ncaaf', displayName: 'San José State Spartans' }],
    });
    expect(ncaaf.structuredContent).not.toHaveProperty('notice');

    const miss = await runToolContract(sportsFindTeam, {
      query: 'No Such College Team',
      league: 'ncaab',
    });
    expect(miss.isError).toBe(true);
    expect(miss.structuredContent).toMatchObject({
      error: { data: { reason: 'no_match' } },
    });

    expect(tsdbCalls).toEqual([]);
    expect(tsdbBomb).not.toHaveBeenCalled();
  });

  it('bounds a hung TheSportsDB lookup in scoped searches without blocking ESPN results', async () => {
    vi.useFakeTimers();
    install(
      [],
      (slug) =>
        slug === 'nfl'
          ? Response.json({
              sports: [
                {
                  leagues: [
                    {
                      teams: [
                        {
                          team: {
                            id: '26',
                            displayName: 'Seattle Seahawks',
                            name: 'Seahawks',
                            abbreviation: 'SEA',
                          },
                        },
                      ],
                    },
                  ],
                },
              ],
            })
          : undefined,
      (_url, signal) =>
        new Promise<Response>((_, reject) =>
          signal.addEventListener('abort', () => reject(signal.reason), { once: true }),
        ),
    );

    const pending = runToolContract(sportsFindTeam, { query: 'Seahawks', league: 'nfl' });
    await vi.advanceTimersByTimeAsync(4_500);
    const result = await pending;
    expect(result.isError).toBeUndefined();
    expect(result.structuredContent).toMatchObject({
      teams: [{ espnId: '26', displayName: 'Seattle Seahawks', leagueKey: 'nfl' }],
      notice: 'TheSportsDB unavailable. Retry later for TheSportsDB results.',
    });
    expect(tsdbCalls).toHaveLength(1);
  });

  it('keeps scoped 401/403/400/404/422 terminal and aborts sibling ESPN fetches via stop.signal', async () => {
    for (const status of [401, 403, 400, 404, 422]) {
      let siblingAborted = false;
      install(
        [],
        (_slug, signal) =>
          new Promise<Response>((_, reject) => {
            signal.addEventListener(
              'abort',
              () => {
                siblingAborted = true;
                reject(signal.reason);
              },
              { once: true },
            );
          }),
        () => new Response('rejected', { status }),
      );

      await expect(
        sportsFindTeam.handler(
          { query: 'Arsenal', league: 'epl' },
          createMockContext({ errors: sportsFindTeam.errors }),
        ),
      ).rejects.toThrow();
      expect(siblingAborted, `status ${status}`).toBe(true);
    }
  });

  it('keeps caller external timeout terminal even while TSDB wait is internally bounded', async () => {
    const caller = new AbortController();
    install(
      [],
      () => undefined,
      (_url, signal) =>
        new Promise<Response>((_, reject) => {
          signal.addEventListener('abort', () => reject(signal.reason), { once: true });
          queueMicrotask(() => caller.abort(new DOMException('Caller timed out.', 'TimeoutError')));
        }),
    );
    await expect(
      sportsFindTeam.handler(
        { query: 'Arsenal', league: 'epl' },
        createMockContext({ signal: caller.signal, errors: sportsFindTeam.errors }),
      ),
    ).rejects.toMatchObject({
      data: { errorSource: 'FetchSignalTimeout' },
    });
  });

  it('combines accent-folded query, strTeamAlternate linking, and folded dedup across providers', async () => {
    install(
      [
        {
          idTeam: '133729',
          idESPN: '0',
          strTeam: 'Club Atletico de Madrid',
          strTeamAlternate: 'Atlético Madrid, Atleti',
          strTeamShort: '',
          strLeague: 'Spanish La Liga',
          strStadium: 'Riyadh Air Metropolitano',
        },
      ],
      (slug) =>
        slug === 'esp.1'
          ? Response.json({
              sports: [
                {
                  leagues: [
                    {
                      teams: [
                        {
                          team: {
                            id: '1068',
                            displayName: 'Atlético Madrid',
                            name: 'Atlético Madrid',
                            location: 'Atlético Madrid',
                            abbreviation: 'ATM',
                          },
                        },
                      ],
                    },
                  ],
                },
              ],
            })
          : undefined,
    );

    const linked = await runToolContract(sportsFindTeam, {
      query: 'Atletico Madrid',
      league: 'laliga',
    });
    expect(linked.isError).toBeUndefined();
    expect(linked.structuredContent).toMatchObject({
      teams: [
        {
          id: 'tsdb:133729',
          displayName: 'Atlético Madrid',
          abbreviation: 'ATM',
          espnId: '1068',
          tsdbId: '133729',
          leagueKey: 'laliga',
        },
      ],
      totalFound: 1,
    });

    // Reverse direction + TSDB 429 outage combined
    install(
      [],
      (slug) =>
        slug === 'uefa.champions'
          ? Response.json({
              sports: [
                {
                  leagues: [
                    {
                      teams: [
                        { team: { id: '2980', displayName: 'Bodo/Glimt', abbreviation: 'BODO' } },
                        { team: { id: '436', displayName: 'Fenerbahce', abbreviation: 'FEN' } },
                      ],
                    },
                  ],
                },
              ],
            })
          : undefined,
      () => new Response('rate limited', { status: 429, headers: { 'Retry-After': '120' } }),
    );

    const bodo = await runToolContract(sportsFindTeam, { query: 'Bodø/Glimt', league: 'ucl' });
    expect(bodo.isError).toBeUndefined();
    expect(bodo.structuredContent).toMatchObject({
      teams: [{ espnId: '2980', displayName: 'Bodo/Glimt', leagueKey: 'ucl' }],
      notice: 'TheSportsDB unavailable. Retry later for TheSportsDB results.',
    });

    const fener = await runToolContract(sportsFindTeam, { query: 'Fenerbahçe', league: 'ucl' });
    expect(fener.isError).toBeUndefined();
    expect(fener.structuredContent).toMatchObject({
      teams: [{ espnId: '436', displayName: 'Fenerbahce', leagueKey: 'ucl' }],
      notice: 'TheSportsDB unavailable. Retry later for TheSportsDB results.',
    });
  });

  it('resolves returned displayName and leagueKey in follow-up sports_get_team and sports_get_schedule without team_not_found', async () => {
    const clippersTsdb = {
      idTeam: '134866',
      idESPN: '0',
      strTeam: 'Los Angeles Clippers',
      strTeamAlternate: 'LA Clippers',
      strTeamShort: 'LAC',
      strLeague: 'NBA',
      strStadium: 'Intuit Dome',
    };
    const clippersEspn = {
      id: '12',
      displayName: 'LA Clippers',
      name: 'Clippers',
      location: 'LA',
      abbreviation: 'LAC',
    };
    vi.stubGlobal('fetch', async (input: URL | string) => {
      const url = new URL(String(input));
      if (url.hostname === 'www.thesportsdb.com') return Response.json({ teams: [clippersTsdb] });
      if (url.pathname.endsWith('/nba/teams')) {
        return Response.json({ sports: [{ leagues: [{ teams: [{ team: clippersEspn }] }] }] });
      }
      if (url.pathname.includes('/nba/teams/12/schedule')) {
        return Response.json({ events: [] });
      }
      if (url.pathname.includes('/nba/teams/12')) {
        return Response.json({ team: { ...clippersEspn, athletes: [], nextEvent: [] } });
      }
      return Response.json({ sports: [{ leagues: [{ teams: [] }] }] });
    });

    const found = await runToolContract(sportsFindTeam, {
      query: 'Los Angeles Clippers',
      league: 'nba',
    });
    expect(found.isError).toBeUndefined();
    const structured = found.structuredContent as {
      teams: Array<{ leagueKey: 'nba'; displayName: string }>;
    };
    const team = structured.teams[0];
    expect(team).toMatchObject({ leagueKey: 'nba', displayName: 'LA Clippers' });

    const detail = await runToolContract(sportsGetTeam, {
      league: team!.leagueKey,
      team_name: team!.displayName,
    });
    expect(detail.isError).toBeUndefined();

    const schedule = await runToolContract(sportsGetSchedule, {
      league: team!.leagueKey,
      team_name: team!.displayName,
      date_from: '2026-12-20',
      date_to: '2026-12-26',
    });
    expect(schedule.isError).toBeUndefined();
  });

  it('preserves espnId in pass-2 aliases after follow-up displayName overwrites TSDB displayName', async () => {
    install(
      [
        {
          idTeam: '135253',
          idESPN: '0',
          strTeam: 'Chicago White Sox',
          strTeamAlternate: 'White Sox',
          strTeamShort: 'CWS',
          strLeague: 'Major League Baseball',
          strStadium: 'Rate Field',
        },
      ],
      (slug) => {
        if (slug === 'mlb') {
          return Response.json({
            sports: [
              {
                leagues: [
                  {
                    teams: [
                      {
                        team: {
                          id: '4',
                          displayName: 'Chicago White Sox',
                          name: 'White Sox',
                          location: 'Chicago',
                          abbreviation: 'CHW',
                        },
                      },
                    ],
                  },
                ],
              },
            ],
          });
        }
        if (slug === 'statsapi') {
          return Response.json({
            teams: [
              {
                id: 145,
                name: 'White Sox',
                teamName: 'White Sox',
                abbreviation: 'CWS',
                venue: { name: 'Rate Field' },
              },
            ],
          });
        }
        return;
      },
    );

    const result = await runToolContract(sportsFindTeam, { query: 'CWS', league: 'mlb' });
    expect(result.isError).toBeUndefined();
    expect(result.structuredContent).toMatchObject({
      teams: [
        {
          tsdbId: '135253',
          mlbId: 145,
          espnId: '4',
          displayName: 'White Sox',
          leagueKey: 'mlb',
        },
      ],
      totalFound: 1,
    });
    expect(JSON.stringify(result.content)).toContain('ESPN: 4 | MLB: 145 | TSDB: 135253');
  });
});
