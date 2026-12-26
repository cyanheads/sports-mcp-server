/**
 * @fileoverview Provider-calendar and selector regressions through real services and both MCP surfaces.
 * @module tests/tools/calendar-contract.test
 */
import { createMockContext, runToolContract } from '@cyanheads/mcp-ts-core/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { sportsFindTeam } from '@/mcp-server/tools/definitions/sports-find-team.tool.js';
import { sportsGetSchedule } from '@/mcp-server/tools/definitions/sports-get-schedule.tool.js';
import { sportsGetScores } from '@/mcp-server/tools/definitions/sports-get-scores.tool.js';
import { sportsGetTeam } from '@/mcp-server/tools/definitions/sports-get-team.tool.js';
import * as espn from '@/services/espn/espn-service.js';
import * as mlb from '@/services/mlb/mlb-service.js';
import * as tsdb from '@/services/thesportsdb/thesportsdb-service.js';
import collegeDefaults from '../fixtures/college-default-inventories.json' with { type: 'json' };
import collegeIds from '../fixtures/college-inventory-ids.json' with { type: 'json' };
import fixtures from '../fixtures/espn-calendar.json' with { type: 'json' };
import { structured } from '../helpers/tool-result.js';

const calls: URL[] = [];

function callAt(index: number): URL {
  const url = calls[index];
  expect(url).toBeDefined();
  if (!url) throw new Error(`Expected fetch call at index ${index}`);
  return url;
}

/** Native HTTP fake: route queries exactly, leaving normalization and retry intact. */
function install(response: (url: URL) => unknown | Response) {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string | URL | Request) => {
      const url = new URL(String(input));
      calls.push(url);
      const body = response(url);
      return body instanceof Response ? body : Response.json(body);
    }),
  );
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

describe('pre-change characterization', () => {
  it('retains spring games for a single MLB team day, regardless of the UTC start date', async () => {
    install((url) =>
      url.pathname.endsWith('/teams')
        ? fixtures['mlb-teams']
        : {
            dates: [
              {
                date: '2026-03-05',
                games: [{ gamePk: 42, gameType: 'S', gameDate: '2026-03-06T01:00:00Z' }],
              },
            ],
          },
    );
    const result = await runToolContract(sportsGetSchedule, {
      league: 'mlb',
      team_name: 'SEA',
      date_to: '2026-03-05',
    });
    expect(calls).toHaveLength(2);
    expect(Object.fromEntries(callAt(1).searchParams)).toMatchObject({
      teamId: '136',
      startDate: '2026-03-05',
      endDate: '2026-03-05',
    });
    expect(callAt(1).searchParams.has('gameType')).toBe(false);
    expect(result.structuredContent).toMatchObject({ games: [{ id: 'mlb:42' }] });
    expect(JSON.stringify(result.content)).toContain('2026-03-06T01:00:00Z');
  });
  it('keeps source-default league reads and source-prefixed IDs on both surfaces', async () => {
    install(() => fixtures['nfl-day']);
    const result = await runToolContract(sportsGetSchedule, { league: 'nfl' });
    expect(calls).toHaveLength(1);
    expect(callAt(0).searchParams.has('dates')).toBe(false);
    expect(result.structuredContent).toMatchObject({ games: [{ id: 'espn:401872980' }] });
    expect(JSON.stringify(result.content)).toContain('espn:401872980');
  });
  it('preserves sparse and object-score normalization', async () => {
    install(() => fixtures['arsenal-results']);
    const games = await new espn.EspnService().getTeamSchedule(
      'soccer',
      'eng.1',
      '359',
      null,
      createMockContext(),
    );
    const game = games.find((game) => game.id === 'espn:401879268');
    expect(game).toMatchObject({ id: 'espn:401879268', status: 'final' });
    expect(game?.homeTeam.score).not.toContain('[object');
    expect(game?.venue).toBeNull();
  });
});

describe('canonical calendar and team regressions', () => {
  it('shares MLB season reads across tools, paging all statuses in provider-day order', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-25T00:00:00Z'));
    const final = {
      gamePk: 11,
      gameType: 'R',
      gameDate: '2026-09-27T23:00:00Z',
      status: { abstractGameState: 'Final', detailedState: 'Game Over' },
    };
    const cancelled = {
      ...final,
      gamePk: 12,
      gameDate: '2026-09-28T01:00:00Z',
      status: { abstractGameState: 'Final', detailedState: 'Cancelled' },
    };
    const next = {
      ...final,
      gamePk: 13,
      gameDate: '2027-03-25T01:00:00Z',
      status: { abstractGameState: 'Preview', detailedState: 'Scheduled' },
    };
    install((url) => {
      if (url.pathname.endsWith('/teams')) return fixtures['mlb-teams'];
      if (url.pathname.endsWith('/roster')) return { roster: [] };
      switch (url.searchParams.get('season')) {
        case '2026':
          return {
            dates: [
              { date: '2026-09-27', games: [final, final] },
              { date: '2026-09-26', games: [cancelled] },
            ],
          };
        case '2027':
          return { dates: [{ date: '2027-03-24', games: [next] }] };
        default:
          return { dates: [] };
      }
    });
    const args = { league: 'mlb' as const, team_name: 'SEA' };
    const team = await runToolContract(sportsGetTeam, args);
    expect(team.structuredContent).toMatchObject({
      team: { record: null, standingSummary: null },
      recentResults: [{ id: 'mlb:11' }],
      upcomingFixtures: [{ id: 'mlb:13' }],
    });
    expect(
      calls
        .filter((u) => u.pathname.endsWith('/schedule'))
        .map((u) => u.searchParams.get('season')),
    ).toEqual(['2026', '2027']);
    const page = (offset: number) =>
      runToolContract(sportsGetSchedule, { ...args, limit: 2, offset });
    const first = await page(0);
    expect(first.structuredContent).toMatchObject({
      games: [{ id: 'mlb:12', status: 'cancelled', statusDetail: 'Cancelled' }, { id: 'mlb:11' }],
      availableGames: 3,
      nextOffset: 2,
      truncated: true,
    });
    for (const response of [team, first]) {
      expect(structured(response).scope).toMatch(/2026.*2027/);
      expect(JSON.stringify(response.content)).toMatch(/2026.*2027/);
    }
    expect(JSON.stringify(first.content)).toContain('Cancelled');
    expect(JSON.stringify(first.content)).toContain('nextOffset');
    const last = await page(2);
    expect(last.structuredContent).toMatchObject({ games: [{ id: 'mlb:13' }], truncated: false });
    expect(JSON.stringify(last.content)).toContain('mlb:13');
    const beyond = await page(4);
    expect(beyond.structuredContent).toMatchObject({
      games: [],
      availableGames: 3,
      truncated: false,
    });
    expect(JSON.stringify(beyond.content)).toContain('0 games');
  });
  it.each([
    ['2026-03-09T04:30:00Z', '2026-03-09'],
    ['2026-11-02T04:30:00Z', '2026-11-01'],
  ])('tracks the Eastern offset after DST transitions at %s', async (instant, date) => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(instant));
    install(() => ({ events: [] }));
    const result = await runToolContract(sportsGetScores, { league: 'nfl' });
    expect(structured(result).date).toBe(date);
    expect(JSON.stringify(result.content)).toContain(date);
  });
  it('does not skip preseason when event phase disagrees with stale top-level metadata', async () => {
    install((url) =>
      url.searchParams.get('seasontype') === '1'
        ? fixtures['lakers-default']
        : url.searchParams.get('seasontype') === '3'
          ? { events: [] }
          : fixtures['lakers-regular'],
    );
    const games = await new espn.EspnService().getTeamSchedule(
      'basketball',
      'nba',
      '13',
      null,
      createMockContext(),
    );
    expect(calls.some((url) => url.searchParams.get('seasontype') === '1')).toBe(true);
    expect(games.some((game) => game.id === 'espn:401898716')).toBe(true);
  });
  it.each([
    ['nfl', 'Seahawks', '2025-11-02', 'seahawks-2025', '401772926'],
    ['epl', 'Arsenal', '2026-10-18', 'arsenal-fixtures', '401878769'],
  ] as const)(
    'uses bounded historical/fixture scoreboard membership for %s %s',
    async (league, team_name, date, key, id) => {
      const body = fixtures[key];
      const event = body.events.find((event) => event.id === id);
      expect(event).toBeDefined();
      install((url) =>
        url.pathname.endsWith('/teams')
          ? fixtures[league === 'nfl' ? 'nfl-teams' : 'epl-teams']
          : { events: [event] },
      );
      const result = await runToolContract(sportsGetSchedule, {
        league,
        team_name,
        date_from: date,
        date_to: date,
      });
      expect(structured(result).games).toEqual([expect.objectContaining({ id: `espn:${id}` })]);
      expect(JSON.stringify(result.content)).toContain(`espn:${id}`);
      expect(calls.at(-1)?.pathname).toContain('/scoreboard');
      expect(calls.at(-1)?.searchParams.get('dates')).toBe(date.replaceAll('-', ''));
    },
  );
  it('includes Lakers regular-season fixtures in the preseason team summary', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-10-13T12:00:00Z'));
    const teams = {
      sports: [
        {
          leagues: [
            {
              teams: [
                {
                  team: {
                    id: '13',
                    name: 'Lakers',
                    displayName: 'Los Angeles Lakers',
                    abbreviation: 'LAL',
                    location: 'Los Angeles',
                  },
                },
              ],
            },
          ],
        },
      ],
    };
    install((url) =>
      url.pathname.endsWith('/teams')
        ? teams
        : url.pathname.endsWith('/schedule')
          ? url.searchParams.get('seasontype') === '2'
            ? fixtures['lakers-regular']
            : fixtures['lakers-default']
          : { athletes: [] },
    );
    const result = await runToolContract(sportsGetTeam, { league: 'nba', team_name: 'Lakers' });
    expect(structured(result).upcomingFixtures).toEqual(
      expect.arrayContaining([expect.objectContaining({ id: 'espn:401909092' })]),
    );
    expect(JSON.stringify(result.content)).toContain('espn:401909092');
  });
  it.each([
    ['ncaaf', 'Washington Huskies', '264'],
    ['ncaab', 'Gonzaga Bulldogs', '2250'],
    ['ncaab', 'Montana Grizzlies', '149'],
  ] as const)(
    'resolves %s %s through lookup, schedule, and multi-result search',
    async (league, name, id) => {
      install((url) =>
        url.pathname.endsWith('/teams')
          ? fixtures[`${league}-teams-full`]
          : { teams: null, events: [], athletes: [] },
      );
      const lookup = await runToolContract(sportsGetTeam, { league, team_name: name });
      expect(lookup.structuredContent).toMatchObject({ team: { id: `espn:${id}` } });
      expect(JSON.stringify(lookup.content)).toContain(`espn:${id}`);
      const schedule = await runToolContract(sportsGetSchedule, {
        league,
        team_name: name,
        date_from: '2026-10-08',
      });
      expect(schedule.isError).not.toBe(true);
      expect(structured(schedule).games).toEqual([]);
      const search = await runToolContract(sportsFindTeam, { league, query: name });
      expect(search.structuredContent).toMatchObject({
        teams: expect.arrayContaining([expect.objectContaining({ id: `espn:${id}` })]),
      });
      expect(JSON.stringify(search.content)).toContain(`espn:${id}`);
    },
  );
  it.each([
    ['nfl', ' Seahawks ', 'espn:26'],
    ['nfl', 'Seattle Seahawks', 'espn:26'],
    ['nfl', 'NYJ', 'espn:20'],
    ['mlb', 'BOS', 'mlb:111'],
    ['mlb', 'Boston Red Sox', 'mlb:111'],
    ['mlb', 'Mariners', 'mlb:136'],
  ] as const)('preserves unique selector %s %s', async (league, name, id) => {
    install((url) =>
      url.pathname.endsWith('/teams')
        ? league === 'mlb'
          ? fixtures['mlb-teams']
          : fixtures['nfl-teams']
        : { events: [], dates: [], athletes: [], roster: [] },
    );
    const result = await runToolContract(sportsGetTeam, { league, team_name: name });
    expect(result.structuredContent).toMatchObject({ team: { id } });
    expect(JSON.stringify(result.content)).toContain(id);
  });
  it.each([
    ['nfl', 'New York', ['New York Giants', 'New York Jets']],
    ['mlb', 'Sox', ['Boston Red Sox', 'Chicago White Sox']],
  ] as const)(
    'rejects %s %s with both complete candidate surfaces',
    async (league, team_name, names) => {
      install(() => (league === 'mlb' ? fixtures['mlb-teams'] : fixtures['nfl-teams']));
      for (const definition of [sportsGetTeam, sportsGetSchedule]) {
        const result = await runToolContract(definition, { league, team_name });
        expect(result.structuredContent).toMatchObject({
          error: {
            code: -32007,
            data: { reason: 'ambiguous_team', candidates: expect.any(Array) },
          },
        });
        for (const name of names) expect(JSON.stringify(result.content)).toContain(name);
      }
    },
  );
  it('pages a complete same-day Division I slate with defaults, second page, and past-end', async () => {
    install(() => fixtures['ncaab-all-plain']);
    const first = await runToolContract(sportsGetSchedule, {
      league: 'ncaab',
      date_from: '2025-12-06',
    });
    const second = await runToolContract(sportsGetSchedule, {
      league: 'ncaab',
      date_from: '2025-12-06',
      offset: 100,
    });
    const past = await runToolContract(sportsGetSchedule, {
      league: 'ncaab',
      date_from: '2025-12-06',
      offset: 116,
    });
    expect(first.structuredContent).toMatchObject({
      availableGames: 116,
      effectiveLimit: 100,
      truncated: true,
      nextOffset: 100,
    });
    expect(second.structuredContent).toMatchObject({
      availableGames: 116,
      truncated: false,
      totalReturned: 16,
    });
    expect(structured(second).nextDateFrom).toBeUndefined();
    expect(past.structuredContent).toMatchObject({ games: [], totalReturned: 0, truncated: false });
    const ids = [
      ...(structured(first).games as Array<{ id: string }>),
      ...(structured(second).games as Array<{ id: string }>),
    ].map((game) => game.id);
    expect(new Set(ids).size).toBe(116);
    for (const result of [first, second])
      for (const game of structured(result).games as Array<{ id: string }>)
        expect(JSON.stringify(result.content)).toContain(game.id);
    expect(JSON.stringify(first.content)).toContain('nextOffset');
  });
  it('clamps a large limit to 200 and exposes original bounds on both surfaces', async () => {
    install(() => ({
      events: Array.from({ length: 205 }, (_, i) => ({
        ...fixtures['nfl-day'].events[0],
        id: String(i),
      })),
    }));
    const result = await runToolContract(sportsGetSchedule, {
      league: 'nfl',
      date_from: '2026-10-08',
      limit: 1000,
    });
    expect(result.structuredContent).toMatchObject({
      totalReturned: 200,
      availableGames: 205,
      effectiveLimit: 200,
      truncated: true,
      nextOffset: 200,
      notice: expect.stringContaining('1000'),
    });
    expect(JSON.stringify(result.content)).toContain('clamped to 200');
  });
  it('finishes every row page before advancing into a subsequent date window', async () => {
    install((url) => ({
      events: (url.searchParams.get('dates') === '20261008'
        ? ['0', '1', '2']
        : url.searchParams.get('dates') === '20261009'
          ? ['2', '3', '4']
          : url.searchParams.get('dates') === '20261015'
            ? ['5', '6', '7']
            : []
      ).map((id) => ({
        ...fixtures['nfl-day'].events[0],
        id,
      })),
    }));
    const bounds = {
      league: 'nfl' as const,
      date_from: '2026-10-08',
      date_to: '2026-10-15',
      limit: 2,
    };
    const first = await runToolContract(sportsGetSchedule, bounds);
    const second = await runToolContract(sportsGetSchedule, { ...bounds, offset: 2 });
    const last = await runToolContract(sportsGetSchedule, { ...bounds, offset: 4 });
    const past = await runToolContract(sportsGetSchedule, { ...bounds, offset: 8 });
    for (const [result, ids] of [
      [first, ['espn:0', 'espn:1']],
      [second, ['espn:2', 'espn:3']],
      [last, ['espn:4']],
    ] as const) {
      const body = structured(result);
      expect((body.games as Array<{ id: string }> | undefined)?.map((game) => game.id)).toEqual(
        ids,
      );
      expect(body.availableGames).toBe(5);
      for (const id of ids) expect(JSON.stringify(result.content)).toContain(id);
    }
    expect(structured(first).nextOffset).toBe(2);
    expect(second.structuredContent).toMatchObject({ nextOffset: 4 });
    expect(structured(second).nextDateFrom).toBeUndefined();
    expect(last.structuredContent).toMatchObject({
      totalReturned: 1,
      nextDateFrom: '2026-10-15',
      requestedDateTo: '2026-10-15',
    });
    expect(past.structuredContent).toMatchObject({ games: [], nextDateFrom: '2026-10-15' });
    const next = await runToolContract(sportsGetSchedule, {
      ...bounds,
      date_from: structured(last).nextDateFrom,
    });
    expect(next.structuredContent).toMatchObject({
      servedDateFrom: '2026-10-15',
      servedDateTo: '2026-10-15',
      nextOffset: 2,
    });
    expect(structured(next).nextDateFrom).toBeUndefined();
    expect(
      (structured(next).games as Array<{ id: string }> | undefined)?.map((game) => game.id),
    ).toEqual(['espn:5', 'espn:6']);
    const repeated = await runToolContract(sportsGetSchedule, { ...bounds, offset: 2 });
    expect(repeated.structuredContent).toEqual(second.structuredContent);
  });
  it('retains date continuation for an empty served subwindow', async () => {
    install(() => ({ events: [] }));
    const result = await runToolContract(sportsGetSchedule, {
      league: 'nfl',
      date_from: '2026-10-08',
      date_to: '2026-12-31',
    });
    expect(result.structuredContent).toMatchObject({
      games: [],
      availableGames: 0,
      truncated: true,
      nextDateFrom: '2026-10-15',
    });
    expect(JSON.stringify(result.content)).toContain('2026-12-31');
  });
  it('fetches a seven-day MLB range once and preserves the provider day over UTC', async () => {
    install(() => ({
      dates: [
        {
          date: '2026-10-08',
          games: [
            {
              gamePk: 1,
              gameDate: '2026-10-09T02:00Z',
              teams: {
                home: { team: { id: 1, name: 'Home', abbreviation: 'H' } },
                away: { team: { id: 2, name: 'Away', abbreviation: 'A' } },
              },
            },
          ],
        },
      ],
    }));
    const result = await runToolContract(sportsGetSchedule, {
      league: 'mlb',
      date_from: '2026-10-08',
      date_to: '2026-12-31',
    });
    expect(calls).toHaveLength(1);
    expect(callAt(0).searchParams.get('endDate')).toBe('2026-10-14');
    expect(result.structuredContent).toMatchObject({
      games: [{ id: 'mlb:1', startTimeUtc: '2026-10-09T02:00Z' }],
      nextDateFrom: '2026-10-15',
    });
    expect(JSON.stringify(result.content)).toContain('mlb:1');
  });
  it('cancellation after a successful first day never becomes a partial success', async () => {
    const caller = new AbortController();
    install(() => {
      caller.abort();
      return fixtures['nfl-day'];
    });
    const result = await runToolContract(
      sportsGetSchedule,
      { league: 'nfl', date_from: '2026-10-08', date_to: '2026-10-09' },
      { context: { signal: caller.signal } },
    );
    expect(result.structuredContent).toMatchObject({ error: { code: -32011 } });
    expect(result.isError).toBe(true);
    expect(calls).toHaveLength(1);
  });
  it.each([{ offset: -1 }, { limit: 0 }, { limit: 1.5 }, { league: 'unknown' }])(
    'rejects invalid pagination or league before fetch %j',
    async (args) => {
      install(() => ({ events: [] }));
      const result = await runToolContract(sportsGetSchedule, {
        league: 'nfl',
        ...args,
      } as unknown as Parameters<typeof runToolContract<typeof sportsGetSchedule>>[1]);
      expect(result.structuredContent).toMatchObject({ error: { code: -32602 } });
      expect(calls).toHaveLength(0);
    },
  );
  it('treats optional whitespace and empty date bounds as unset', async () => {
    install(() => fixtures['nfl-day']);
    const result = await runToolContract(sportsGetSchedule, {
      league: 'nfl',
      team_name: '  ',
      date_from: '',
      date_to: '   ',
    });
    expect(result.isError).not.toBe(true);
    expect(calls).toHaveLength(1);
    expect(callAt(0).searchParams.has('dates')).toBe(false);
    expect(structured(result).teamFilter).toBeUndefined();
  });
  it('selects upcoming instants without including a stale scheduled game earlier today', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-10-13T12:00:00Z'));
    const event = fixtures['nfl-day'].events[0];
    expect(event).toBeDefined();
    if (!event) throw new Error('Expected nfl-day fixture event');
    const competition = event.competitions[0];
    expect(competition).toBeDefined();
    if (!competition) throw new Error('Expected nfl-day fixture competition');
    install((url) =>
      url.pathname.endsWith('/teams')
        ? fixtures['nfl-teams']
        : url.pathname.endsWith('/schedule')
          ? {
              events: [
                {
                  ...event,
                  id: 'earlier',
                  status: { type: { state: 'pre', name: 'STATUS_SCHEDULED' } },
                  competitions: [{ ...competition, date: '2026-10-13T11:00Z' }],
                },
                {
                  ...event,
                  id: 'later',
                  status: { type: { state: 'pre', name: 'STATUS_SCHEDULED' } },
                  competitions: [{ ...competition, date: '2026-10-13T13:00Z' }],
                },
              ],
            }
          : { athletes: [] },
    );
    const result = await runToolContract(sportsGetTeam, { league: 'nfl', team_name: 'Cowboys' });
    expect(structured(result).upcomingFixtures).toEqual([
      expect.objectContaining({ id: 'espn:later' }),
    ]);
    expect(JSON.stringify(result.content)).not.toContain('espn:earlier');
  });
  it('orders the retained duplicate record by its provider day rather than its discarded occurrence', async () => {
    const baseEvent = fixtures['nfl-day'].events[0];
    expect(baseEvent).toBeDefined();
    if (!baseEvent) throw new Error('Expected nfl-day fixture event');
    const baseComp = baseEvent.competitions[0];
    expect(baseComp).toBeDefined();
    if (!baseComp) throw new Error('Expected nfl-day fixture competition');
    install((url) => ({
      events:
        url.searchParams.get('dates') === '20261008'
          ? [
              {
                ...baseEvent,
                id: 'duplicate',
                date: '2026-10-08T01:00Z',
                competitions: [{ ...baseComp, date: '2026-10-08T01:00Z' }],
              },
              { ...baseEvent, id: 'other' },
            ]
          : [
              {
                ...baseEvent,
                id: 'duplicate',
                date: '2026-10-09T05:00Z',
                competitions: [{ ...baseComp, date: '2026-10-09T05:00Z' }],
              },
            ],
    }));
    const result = await runToolContract(sportsGetSchedule, {
      league: 'nfl',
      date_from: '2026-10-08',
      date_to: '2026-10-09',
    });
    expect(
      (structured(result).games as Array<{ id: string }> | undefined)?.map((game) => game.id),
    ).toEqual(['espn:other', 'espn:duplicate']);
  });
  it('serves the final four-digit calendar day without overflowing its acquisition loop', async () => {
    install((url) =>
      url.searchParams.get('dates') === '99991231'
        ? fixtures['nfl-day']
        : new Response('Out-of-window request', { status: 400 }),
    );
    const result = await runToolContract(sportsGetSchedule, {
      league: 'nfl',
      date_from: '9999-12-31',
      date_to: '9999-12-31',
    });
    expect(result.structuredContent).toMatchObject({
      servedDateFrom: '9999-12-31',
      servedDateTo: '9999-12-31',
      truncated: false,
    });
    expect(calls).toHaveLength(1);
    expect(callAt(0).searchParams.get('dates')).toBe('99991231');
  });
  it('preserves the provider October 8 Cowboys game across UTC midnight', async () => {
    install((url) =>
      url.pathname.endsWith('/teams') ? fixtures['nfl-teams'] : fixtures['nfl-day'],
    );
    const result = await runToolContract(sportsGetSchedule, {
      league: 'nfl',
      team_name: 'Cowboys',
      date_from: '2026-10-08',
      date_to: '2026-10-08',
    });
    expect(result.structuredContent).toMatchObject({ games: [{ id: 'espn:401872980' }] });
    expect(JSON.stringify(result.content)).toContain('espn:401872980');
    expect(calls.at(-1)?.searchParams.get('dates')).toBe('20261008');
  });
  it('acquires each served day once and preserves a classified second-day failure', async () => {
    install((url) =>
      url.searchParams.get('dates') === '20261008'
        ? fixtures['nfl-day']
        : new Response('rejected', { status: 400 }),
    );
    const result = await runToolContract(sportsGetSchedule, {
      league: 'nfl',
      date_from: '2026-10-08',
      date_to: '2026-10-09',
    });
    expect(result.structuredContent).toMatchObject({
      error: { code: -32602, data: { status: 400 } },
    });
    expect(calls.map((u) => u.searchParams.get('dates'))).toEqual(['20261008', '20261009']);
    expect(JSON.stringify(result.content)).toContain('Recovery:');
  });
  it.each(['ncaaf', 'ncaab'])('gets the complete %s inventory', async (league) => {
    install((url) =>
      url.searchParams.get('limit') === '1000'
        ? fixtures[`${league}-teams-full` as 'ncaaf-teams-full']
        : collegeDefaults[`${league}-teams-default` as 'ncaaf-teams-default'],
    );
    const games = await new espn.EspnService().getTeams(
      league === 'ncaaf' ? 'football' : 'basketball',
      league === 'ncaaf' ? 'college-football' : 'mens-college-basketball',
      createMockContext(),
    );
    expect(callAt(0).searchParams.get('limit')).toBe('1000');
    expect(games.some((t) => t.espnId === (league === 'ncaaf' ? '264' : '2250'))).toBe(true);
  });
  it.each(['ncaaf', 'ncaab'] as const)(
    'normalizes every %s inventory ID with parity against the limit2000 capture',
    async (league) => {
      const leagueEntry = fixtures[`${league}-teams-full`].sports[0]?.leagues[0];
      expect(leagueEntry).toBeDefined();
      if (!leagueEntry) throw new Error('Expected league fixture');
      const selected = leagueEntry.teams;
      const projection = {
        sports: [
          {
            leagues: [
              {
                teams: collegeIds[league].full.map(
                  (id) => selected.find((record) => record.team.id === id) ?? { team: { id } },
                ),
              },
            ],
          },
        ],
      };
      install((url) =>
        url.searchParams.get('limit') === '1000'
          ? projection
          : collegeDefaults[`${league}-teams-default`],
      );
      const records = await new espn.EspnService().getTeams(
        league === 'ncaaf' ? 'football' : 'basketball',
        league === 'ncaaf' ? 'college-football' : 'mens-college-basketball',
        createMockContext(),
      );
      expect(records.map((record) => record.espnId)).toEqual(collegeIds[league]['2000']);
    },
  );
  it('includes Division I Montana game and discloses basketball scope', async () => {
    install((url) =>
      url.searchParams.get('groups') === '50'
        ? fixtures['ncaab-all-plain']
        : fixtures['ncaab-default'],
    );
    const result = await runToolContract(sportsGetScores, {
      league: 'ncaab',
      date: '2025-12-06',
      team_name: 'Montana Grizzlies',
    });
    expect(result.structuredContent).toMatchObject({ games: [{ id: 'espn:401828293' }] });
    expect(JSON.stringify(result.content)).toContain('espn:401828293');
    expect(callAt(0).searchParams.has('limit')).toBe(false);
    expect(sportsGetScores.description).toContain('Division I');
  });
  it('preserves the FBS slate without a restrictive limit and discloses coverage', async () => {
    install((url) =>
      url.searchParams.get('groups') === '80' ? fixtures['ncaaf-fbs'] : fixtures['ncaaf-default'],
    );
    const result = await runToolContract(sportsGetScores, { league: 'ncaaf', date: '2026-10-10' });
    expect(structured(result).games).toHaveLength(fixtures['ncaaf-default'].events.length);
    expect(callAt(0).searchParams.get('groups')).toBe('80');
    expect(callAt(0).searchParams.has('limit')).toBe(false);
    expect(JSON.stringify(result)).toContain('FBS');
  });
  it('reports a populated slate removed by the team filter with typed enrichment', async () => {
    install(() => fixtures['nfl-day']);
    const result = await runToolContract(sportsGetScores, {
      league: 'nfl',
      date: '2026-10-08',
      team_name: 'zzzz',
    });
    expect(result.structuredContent).toMatchObject({
      games: [],
      emptyReason: 'no_team_matches',
      notice: expect.stringContaining('zzzz'),
      reason: expect.stringContaining('zzzz'),
    });
    expect(JSON.stringify(result.content)).toContain('no_team_matches');
  });
  it('reports a provider-empty slate distinctly', async () => {
    install(() => ({ events: [] }));
    const result = await runToolContract(sportsGetScores, { league: 'nfl', date: '2026-10-08' });
    expect(result.structuredContent).toMatchObject({
      emptyReason: 'no_games',
      notice: expect.stringContaining('No games'),
    });
    expect(JSON.stringify(result.content)).toContain('no_games');
  });
  it.each(['2026-10-13T02:00:00Z', '2026-03-08T04:30:00Z', '2026-11-01T03:30:00Z'])(
    'uses Eastern omitted-score day at %s',
    async (instant) => {
      vi.useFakeTimers();
      vi.setSystemTime(new Date(instant));
      install(() => ({ events: [] }));
      const result = await runToolContract(sportsGetScores, { league: 'nfl' });
      const expected = instant.startsWith('2026-10')
        ? '2026-10-12'
        : instant.startsWith('2026-03')
          ? '2026-03-07'
          : '2026-10-31';
      expect(structured(result).date).toBe(expected);
      expect(JSON.stringify(result.content)).toContain(expected);
    },
  );
  it.each([sportsGetTeam, sportsGetSchedule])(
    '$name rejects United with all canonical candidates',
    async (definition) => {
      install((url) =>
        url.pathname.endsWith('/teams') ? fixtures['epl-teams'] : { events: [], athletes: [] },
      );
      const result = await runToolContract(definition, { league: 'epl', team_name: 'United' });
      expect(result.structuredContent).toMatchObject({
        error: { code: -32007, data: { reason: 'ambiguous_team', candidates: expect.any(Array) } },
      });
      for (const name of ['Leeds United', 'Manchester United', 'Newcastle United'])
        expect(JSON.stringify(result)).toContain(name);
      expect(calls).toHaveLength(1);
    },
  );
  it('prefers Manchester United exact abbreviation over Manchester City partial name', async () => {
    install((url) => (url.pathname.endsWith('/teams') ? fixtures['epl-teams'] : { events: [] }));
    await runToolContract(sportsGetSchedule, { league: 'epl', team_name: ' MAN ' });
    expect(calls.slice(1).every((u) => u.pathname.includes('/teams/360/'))).toBe(true);
    expect(calls.length).toBeGreaterThan(1);
  });
  it('merges soccer fixtures and selects newest completed results', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-10-13T12:00:00Z'));
    install((url) =>
      url.pathname.endsWith('/teams')
        ? fixtures['epl-teams']
        : url.pathname.endsWith('/schedule')
          ? url.searchParams.get('fixture') === 'true'
            ? fixtures['arsenal-fixtures']
            : fixtures['arsenal-results']
          : url.pathname.endsWith('/roster')
            ? { athletes: [] }
            : {},
    );
    const result = await runToolContract(sportsGetTeam, { league: 'epl', team_name: 'Arsenal' });
    expect(result.structuredContent).toMatchObject({
      recentResults: expect.arrayContaining([expect.objectContaining({ id: 'espn:401879268' })]),
      upcomingFixtures: expect.arrayContaining([expect.objectContaining({ id: 'espn:401878769' })]),
    });
    expect(JSON.stringify(result.content)).toContain('espn:401879268');
    expect(JSON.stringify(result.content)).toContain('espn:401878769');
  });
  it('uses NBA provider season year and requested phases despite stale top-level phase', async () => {
    install((url) =>
      url.pathname.endsWith('/teams')
        ? {
            sports: [
              {
                leagues: [
                  {
                    teams: [
                      {
                        team: {
                          id: '13',
                          name: 'Lakers',
                          displayName: 'Los Angeles Lakers',
                          abbreviation: 'LAL',
                          location: 'Los Angeles',
                        },
                      },
                    ],
                  },
                ],
              },
            ],
          }
        : url.searchParams.get('seasontype') === '2'
          ? fixtures['lakers-regular']
          : fixtures['lakers-default'],
    );
    const games = await new espn.EspnService().getTeamSchedule(
      'basketball',
      'nba',
      '13',
      null,
      createMockContext(),
    );
    expect(games.some((g) => g.id === 'espn:401909092')).toBe(true);
    expect(
      calls.some(
        (u) => u.searchParams.get('season') === '2027' && u.searchParams.get('seasontype') === '2',
      ),
    ).toBe(true);
  });
  it('bounds long acquisitions and gives game pages before date continuation', async () => {
    install(() => ({
      events: Array.from({ length: 5 }, (_, i) => ({
        ...fixtures['nfl-day'].events[0],
        id: String(i),
      })),
    }));
    const result = await runToolContract(sportsGetSchedule, {
      league: 'nfl',
      date_from: '2026-10-08',
      date_to: '2026-12-31',
      limit: 2,
    });
    expect(calls).toHaveLength(7);
    expect(result.structuredContent).toMatchObject({
      games: expect.any(Array),
      requestedDateFrom: '2026-10-08',
      requestedDateTo: '2026-12-31',
      servedDateFrom: '2026-10-08',
      servedDateTo: '2026-10-14',
      availableGames: 5,
      effectiveLimit: 2,
      truncated: true,
      nextOffset: 2,
    });
    expect(structured(result).games).toHaveLength(2);
    expect(structured(result).nextDateFrom).toBeUndefined();
    const last = await runToolContract(sportsGetSchedule, {
      league: 'nfl',
      date_from: '2026-10-08',
      date_to: '2026-12-31',
      limit: 2,
      offset: 4,
    });
    expect(last.structuredContent).toMatchObject({ nextDateFrom: '2026-10-15' });
    expect(structured(last).nextOffset).toBeUndefined();
    for (const term of ['2026-12-31', '2026-10-14', 'nextOffset'])
      expect(JSON.stringify(result.content)).toContain(term);
  });
  it.each([{ date_from: '2026-10-08' }, { date_to: '2026-10-08' }])(
    'retrieves a single-bound day %j',
    async (bounds) => {
      install(() => fixtures['nfl-day']);
      const result = await runToolContract(sportsGetSchedule, { league: 'nfl', ...bounds });
      expect(callAt(0).searchParams.get('dates')).toBe('20261008');
      expect(structured(result).games).toHaveLength(1);
    },
  );
  it.each([{ date_from: '2026-02-30' }, { date_from: '2026-09-03', date_to: '2026-09-01' }])(
    'rejects invalid bounds before fetch %j',
    async (bounds) => {
      install(() => ({ events: [] }));
      const result = await runToolContract(sportsGetSchedule, { league: 'nfl', ...bounds });
      expect(result.isError).toBe(true);
      expect(calls).toHaveLength(0);
    },
  );

  it('anchors an undated MLB two-season schedule with zero extra upstream requests (#54)', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-26T18:00:00Z'));
    const buildMlbSeason = (year: number, state: 'Final' | 'Preview', basePk: number) => ({
      dates: Array.from({ length: 162 }, (_, i) => {
        const day = new Date(Date.UTC(year, 2, 26 + i));
        const isoDate = day.toISOString().slice(0, 10);
        return {
          date: isoDate,
          games: [
            {
              gamePk: basePk + i,
              gameType: 'R',
              gameDate: `${isoDate}T20:10:00Z`,
              status: {
                abstractGameState: state,
                detailedState: state === 'Final' ? 'Final' : 'Scheduled',
              },
              teams: {
                home: { team: { id: 136, name: 'Seattle Mariners', abbreviation: 'SEA' } },
                away: { team: { id: 111, name: 'Boston Red Sox', abbreviation: 'BOS' } },
              },
            },
          ],
        };
      }),
    });
    const season2026 = buildMlbSeason(2026, 'Final', 823000);
    const season2027 = buildMlbSeason(2027, 'Preview', 852500);
    install((url) => {
      if (url.pathname.endsWith('/teams')) return fixtures['mlb-teams'];
      return url.searchParams.get('season') === '2027' ? season2027 : season2026;
    });

    const anchored = await runToolContract(sportsGetSchedule, {
      league: 'mlb',
      team_name: 'Seattle Mariners',
    });
    expect(calls).toHaveLength(3);
    expect(anchored.structuredContent).toMatchObject({
      availableGames: 324,
      effectiveLimit: 100,
      offset: 148,
      totalReturned: 100,
      truncated: true,
      nextOffset: 248,
    });
    const anchoredBody = (anchored.structuredContent ?? {}) as {
      games?: Array<{ id: string }>;
      notice?: string;
    };
    const anchoredIds = (anchoredBody.games ?? []).map((g) => g.id);
    expect(anchoredIds[13]).toBe('mlb:823161');
    expect(anchoredIds[14]).toBe('mlb:852500');
    const notice = anchoredBody.notice ?? '';
    expect(notice).toContain('offset 148');
    expect(notice).toContain('offset: 0');
    expect(notice).toContain('nextOffset');
    expect(notice).not.toContain('date_from');
    expect(JSON.stringify(anchored.content)).toContain(notice);

    calls.length = 0;
    const explicitZero = await runToolContract(sportsGetSchedule, {
      league: 'mlb',
      team_name: 'Seattle Mariners',
      offset: 0,
    });
    expect(calls).toHaveLength(3);
    expect(explicitZero.structuredContent).toMatchObject({
      offset: 0,
      totalReturned: 100,
      nextOffset: 100,
      truncated: true,
    });
    const explicitBody = (explicitZero.structuredContent ?? {}) as {
      games?: Array<{ id: string }>;
    };
    expect(explicitBody.games?.[0]?.id).toBe('mlb:823000');
  });

  it('anchors an undated deep-playoff ESPN team schedule with zero extra upstream requests (#54)', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-06-15T18:00:00Z'));
    const baseEvent = fixtures['lakers-regular'].events[0];
    expect(baseEvent).toBeDefined();
    if (!baseEvent) return;
    const makeEvents = (
      count: number,
      startMs: number,
      state: 'post' | 'pre',
      seasonType: number,
      baseId: number,
    ) =>
      Array.from({ length: count }, (_, i) => {
        const date = new Date(startMs + i * 2 * 86_400_000).toISOString().replace('.000Z', 'Z');
        return {
          ...baseEvent,
          id: String(baseId + i),
          date,
          seasonType: { type: seasonType },
          competitions: [
            {
              ...baseEvent.competitions[0],
              date,
              status: {
                type: { state, name: state === 'post' ? 'STATUS_FINAL' : 'STATUS_SCHEDULED' },
              },
            },
          ],
        };
      });
    install((url) => {
      if (url.pathname.endsWith('/teams')) {
        return {
          sports: [
            {
              leagues: [
                {
                  teams: [
                    {
                      team: {
                        id: '25',
                        name: 'Thunder',
                        displayName: 'Oklahoma City Thunder',
                        abbreviation: 'OKC',
                        location: 'Oklahoma City',
                      },
                    },
                  ],
                },
              ],
            },
          ],
        };
      }
      const st = url.searchParams.get('seasontype');
      if (st === '1') {
        return { events: makeEvents(6, Date.parse('2025-10-05T00:00:00Z'), 'post', 1, 1000) };
      }
      if (st === '3') {
        return {
          events: [
            ...makeEvents(13, Date.parse('2026-04-20T00:00:00Z'), 'post', 3, 3000),
            ...makeEvents(2, Date.parse('2026-06-16T00:30:00Z'), 'pre', 3, 3100),
          ],
        };
      }
      return {
        season: { year: 2026, type: 2 },
        events: makeEvents(82, Date.parse('2025-10-22T00:00:00Z'), 'post', 2, 2000),
      };
    });

    const result = await runToolContract(sportsGetSchedule, {
      league: 'nba',
      team_name: 'Oklahoma City Thunder',
    });
    expect(calls).toHaveLength(4);
    expect(result.structuredContent).toMatchObject({
      availableGames: 103,
      effectiveLimit: 100,
      offset: 3,
      totalReturned: 100,
      truncated: false,
    });
    const espnBody = (result.structuredContent ?? {}) as { games?: Array<{ id: string }> };
    expect((espnBody.games ?? []).map((g) => g.id)).toContain('espn:3100');
    expect(JSON.stringify(result.content)).toContain('offset 3');
  });

  it('delivers NHL W-L-OTL records through real EspnService onto both surfaces with zero extra requests (#56)', async () => {
    install((url) => {
      if (url.pathname.endsWith('/teams')) {
        return {
          sports: [
            {
              leagues: [
                {
                  teams: [
                    {
                      team: {
                        id: '124292',
                        name: 'Kraken',
                        displayName: 'Seattle Kraken',
                        abbreviation: 'SEA',
                        location: 'Seattle',
                      },
                    },
                    {
                      team: {
                        id: '11',
                        name: 'Devils',
                        displayName: 'New Jersey Devils',
                        abbreviation: 'NJD',
                        location: 'New Jersey',
                      },
                    },
                  ],
                },
              ],
            },
          ],
        };
      }
      if (url.pathname.endsWith('/teams/124292')) {
        return {
          team: {
            id: '124292',
            name: 'Kraken',
            displayName: 'Seattle Kraken',
            abbreviation: 'SEA',
            location: 'Seattle',
            standingSummary: '12th in Western Conference',
            record: {
              items: [
                {
                  type: 'total',
                  summary: '15-14',
                  stats: [
                    { name: 'wins', value: 15 },
                    { name: 'losses', value: 14 },
                    { name: 'otLosses', value: 7 },
                    { name: 'shootoutLosses', value: 0 },
                  ],
                },
              ],
            },
          },
        };
      }
      if (url.pathname.endsWith('/teams/11')) {
        return {
          team: {
            id: '11',
            name: 'Devils',
            displayName: 'New Jersey Devils',
            abbreviation: 'NJD',
            location: 'New Jersey',
            standingSummary: '2nd in Eastern Conference',
            record: {
              items: [
                {
                  type: 'total',
                  summary: '27-11',
                  stats: [
                    { name: 'wins', value: 27 },
                    { name: 'losses', value: 11 },
                    { name: 'otLosses', value: 0 },
                  ],
                },
              ],
            },
          },
        };
      }
      if (url.pathname.endsWith('/roster')) return { athletes: [] };
      return { events: [] };
    });

    const kraken = await runToolContract(sportsGetTeam, {
      league: 'nhl',
      team_name: 'Seattle Kraken',
    });
    expect(calls).toHaveLength(4);
    expect(kraken.structuredContent).toMatchObject({
      team: { record: { overall: '15-14-7', home: null, road: null } },
    });
    expect(JSON.stringify(kraken.content)).toContain(
      '**Record:** Overall 15-14-7 | Home N/A | Road N/A',
    );

    calls.length = 0;
    const devils = await runToolContract(sportsGetTeam, {
      league: 'nhl',
      team_name: 'New Jersey Devils',
    });
    expect(calls).toHaveLength(4);
    expect(devils.structuredContent).toMatchObject({
      team: { record: { overall: '27-11-0', home: null, road: null } },
    });
    expect(JSON.stringify(devils.content)).toContain(
      '**Record:** Overall 27-11-0 | Home N/A | Road N/A',
    );
  });
});
