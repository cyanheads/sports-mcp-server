/**
 * @fileoverview Unit tests for EspnService internals — focuses on normalizeEvents
 * covering score formats that differ between the scoreboard and schedule endpoints.
 * @module tests/services/espn-service.test
 */

import { createMockContext } from '@cyanheads/mcp-ts-core/testing';
import { describe, expect, it, vi } from 'vitest';

// We test normalizeEvents indirectly via getScoreboard and getTeamSchedule by
// mocking fetch so we don't hit the network.

vi.stubGlobal('fetch', vi.fn());

import { EspnService } from '@/services/espn/espn-service.js';

function stubFetch(body: unknown): void {
  const mockFetch = vi.mocked(fetch);
  mockFetch.mockImplementation(async () => Response.json(body));
}

/** Build a minimal ESPN event stub. score can be a string (scoreboard) or an object (schedule). */
function makeEvent(
  opts: {
    id?: string;
    homeScore?: string | { displayValue: string; value: number; winner?: boolean };
    awayScore?: string | { displayValue: string; value: number; winner?: boolean };
    state?: string;
    statusAtEvent?: boolean; // true = put status on e.status (scoreboard); false = on comp.status
  } = {},
) {
  const {
    id = '999',
    homeScore = '3',
    awayScore = '1',
    state = 'post',
    statusAtEvent = true,
  } = opts;

  const statusObj = {
    period: 2,
    displayClock: "90'+10'",
    type: { state, name: 'STATUS_FULL_TIME', shortDetail: state === 'post' ? 'Final/OT' : null },
  };

  const competition = {
    date: '2026-05-18T19:00Z',
    venue: { fullName: 'Emirates Stadium' },
    competitors: [
      {
        homeAway: 'home',
        team: { id: '10', displayName: 'Home FC', abbreviation: 'HFC' },
        score: homeScore,
      },
      {
        homeAway: 'away',
        team: { id: '20', displayName: 'Away FC', abbreviation: 'AFC' },
        score: awayScore,
      },
    ],
    // Schedule endpoint puts status here; scoreboard endpoint puts it on the event
    ...(statusAtEvent ? {} : { status: statusObj }),
  };

  return {
    id,
    shortName: 'AFC @ HFC',
    // Scoreboard puts status here; schedule endpoint leaves it null
    status: statusAtEvent ? statusObj : null,
    competitions: [competition],
    date: '2026-05-18T19:00Z',
  };
}

describe('EspnService.normalizeEvents', () => {
  const ctx = createMockContext();
  const svc = new EspnService();

  it('omits placeholder scores and clock before play', async () => {
    stubFetch({ events: [makeEvent({ homeScore: '0', awayScore: '0', state: 'pre' })] });
    const [game] = await svc.getScoreboard('soccer', 'eng.1', '2026-05-18', ctx);
    expect(game).toMatchObject({
      homeTeam: { score: null },
      awayTeam: { score: null },
      clock: null,
    });
  });

  it('omits pregame object scores from team schedules', async () => {
    const score = { displayValue: '0', value: 0 };
    stubFetch({
      events: [
        makeEvent({ homeScore: score, awayScore: score, state: 'pre', statusAtEvent: false }),
      ],
    });
    const [game] = await svc.getTeamSchedule('soccer', 'eng.1', '359', null, ctx);
    expect(game).toMatchObject({
      homeTeam: { score: null },
      awayTeam: { score: null },
      clock: null,
      statusDetail: null,
    });
  });

  it.each(['in', 'post'])('keeps real zero scores in state %s', async (state) => {
    stubFetch({ events: [makeEvent({ homeScore: '0', awayScore: '0', state })] });
    const [game] = await svc.getScoreboard('soccer', 'eng.1', '2026-05-18', ctx);
    expect(game).toMatchObject({
      homeTeam: { score: '0' },
      awayTeam: { score: '0' },
      clock: "90'+10'",
      statusDetail: state === 'post' ? 'Final/OT' : null,
    });
  });

  it('parses plain string scores (scoreboard format)', async () => {
    stubFetch({ events: [makeEvent({ homeScore: '3', awayScore: '1' })] });
    const games = await svc.getScoreboard('soccer', 'eng.1', '2026-05-18', ctx);

    expect(games).toHaveLength(1);
    const [game] = games;
    expect(game).toBeDefined();
    if (!game) throw new Error('Expected normalized game');
    expect(game.homeTeam.score).toBe('3');
    expect(game.awayTeam.score).toBe('1');
    expect(game.status).toBe('final');
  });

  it('parses object scores using displayValue (schedule format)', async () => {
    const objScore = { displayValue: '2', value: 2.0, winner: false };
    stubFetch({
      events: [
        makeEvent({
          homeScore: objScore,
          awayScore: { displayValue: '1', value: 1.0, winner: true },
          statusAtEvent: false, // status on comp, like schedule endpoint
        }),
      ],
    });
    const games = await svc.getTeamSchedule('soccer', 'eng.1', '359', null, ctx);

    expect(games).toHaveLength(1);
    const [game] = games;
    expect(game).toBeDefined();
    if (!game) throw new Error('Expected normalized game');
    expect(game.homeTeam.score).toBe('2');
    expect(game.awayTeam.score).toBe('1');
    // Status should be resolved from comp.status when e.status is null
    expect(game.status).toBe('final');
  });

  it('does not produce [object Object] score strings', async () => {
    const objScore = { displayValue: '5', value: 5.0 };
    stubFetch({ events: [makeEvent({ homeScore: objScore, statusAtEvent: false })] });
    const games = await svc.getTeamSchedule('soccer', 'eng.1', '359', null, ctx);

    const [game] = games;
    expect(game).toBeDefined();
    if (!game) throw new Error('Expected normalized game');
    expect(game.homeTeam.score).not.toContain('[object');
  });

  it('uses status from e.status when present (scoreboard)', async () => {
    stubFetch({ events: [makeEvent({ state: 'in', statusAtEvent: true })] });
    const games = await svc.getScoreboard('soccer', 'eng.1', null, ctx);

    const [game] = games;
    expect(game).toBeDefined();
    if (!game) throw new Error('Expected normalized game');
    expect(game.status).toBe('in-progress');
  });

  it('falls back to comp.status when e.status is null (schedule)', async () => {
    stubFetch({
      events: [makeEvent({ state: 'pre', statusAtEvent: false })],
    });
    const games = await svc.getTeamSchedule('soccer', 'eng.1', '359', null, ctx);

    // statusAtEvent: false → status on comp, state: 'pre' → scheduled
    const [game] = games;
    expect(game).toBeDefined();
    if (!game) throw new Error('Expected normalized game');
    expect(game.status).toBe('scheduled');
  });

  it('retrieves every day of a range without sending the rejected paired query', async () => {
    vi.mocked(fetch).mockImplementation(async (input) =>
      Response.json({
        events: [makeEvent({ id: new URL(String(input)).searchParams.get('dates')! })],
      }),
    );
    vi.mocked(fetch).mockClear();
    const games = await svc.getScoreboardRange('football', 'nfl', '2026-09-01', '2026-09-02', ctx);
    expect(games.map(({ id, providerDate }) => ({ id, providerDate }))).toEqual([
      { id: 'espn:20260901', providerDate: '2026-09-01' },
      { id: 'espn:20260902', providerDate: '2026-09-02' },
    ]);

    expect(fetch).toHaveBeenCalledWith(
      'https://site.api.espn.com/apis/site/v2/sports/football/nfl/scoreboard?dates=20260901',
      expect.objectContaining({ signal: expect.any(AbortSignal) }),
    );
    expect(fetch).toHaveBeenCalledWith(
      'https://site.api.espn.com/apis/site/v2/sports/football/nfl/scoreboard?dates=20260902',
      expect.objectContaining({ signal: expect.any(AbortSignal) }),
    );
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it('retries failed range requests through the shared fetch path', async () => {
    vi.useFakeTimers();
    vi.mocked(fetch)
      .mockReset()
      .mockImplementation(async () => new Response('unavailable', { status: 503 }));

    try {
      const rejection = expect(
        svc.getScoreboardRange('football', 'nfl', '2026-09-01', '2026-09-30', ctx),
      ).rejects.toThrow('failed after 4 attempts');
      await vi.runAllTimersAsync();
      await rejection;
      expect(fetch).toHaveBeenCalledTimes(4);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('EspnService team metadata and active rosters', () => {
  const svc = new EspnService();
  it.each(['nba', 'eng.1'])('normalizes flat %s athletes using their positions', async (league) => {
    stubFetch({ athletes: [{ fullName: 'Player', position: { abbreviation: 'G' } }] });
    await expect(
      svc.getTeamRoster('basketball', league, '1', createMockContext()),
    ).resolves.toEqual([{ name: 'Player', position: 'G', jersey: null }]);
  });
  it('excludes inactive NFL groups and keeps athlete positions in active groups', async () => {
    stubFetch({
      athletes: ['offense', 'defense', 'injuredReserveOrOut', 'suspended', 'practiceSquad'].map(
        (position) => ({
          position,
          items: [{ fullName: position, position: { abbreviation: 'QB' }, jersey: '7' }],
        }),
      ),
    });
    await expect(svc.getTeamRoster('football', 'nfl', '26', createMockContext())).resolves.toEqual([
      { name: 'offense', position: 'QB', jersey: '7' },
      { name: 'defense', position: 'QB', jersey: '7' },
    ]);
  });
  it('retains grouped NHL athletes', async () => {
    stubFetch({
      athletes: [
        {
          position: 'goalies',
          items: [{ displayName: 'Goalie', position: { abbreviation: 'G' }, jersey: '0' }],
        },
      ],
    });
    await expect(svc.getTeamRoster('hockey', 'nhl', '1', createMockContext())).resolves.toEqual([
      { name: 'Goalie', position: 'G', jersey: '0' },
    ]);
  });
  it('retains franchise venue metadata', async () => {
    stubFetch({ team: { id: '26', franchise: { venue: { id: 3673, fullName: 'Lumen Field' } } } });
    await expect(
      svc.getTeamDetail('football', 'nfl', '26', createMockContext()),
    ).resolves.toMatchObject({ venueId: '3673', venueName: 'Lumen Field' });
  });
  it('selects usable ESPN record splits by type and preserves the source competition', async () => {
    stubFetch({
      team: {
        id: '359',
        standingSummary: '1st in English Premier League',
        record: {
          items: [
            null,
            { type: 'conference', summary: '9-9' },
            { type: 'home', summary: 4 },
            { type: 'road', summary: '1-2-0' },
            { type: 'total', summary: '  ' },
            { type: 'total', summary: '3-2-1' },
          ],
        },
      },
    });
    await expect(
      svc.getTeamDetail('soccer', 'uefa.champions', '359', createMockContext()),
    ).resolves.toMatchObject({
      record: { overall: '3-2-1', home: null, road: '1-2-0' },
      standingSummary: '1st in English Premier League',
    });
  });
  it.each([
    { items: null },
    { items: {} },
    {
      items: [
        { type: 'total', summary: '' },
        { type: 'league', summary: '8-2' },
      ],
    },
  ])('keeps standings independently of sparse records %j', async (record) => {
    stubFetch({ team: { id: '26', standingSummary: '2nd in NFC West', record } });
    await expect(
      svc.getTeamDetail('football', 'nfl', '26', createMockContext()),
    ).resolves.toMatchObject({
      record: null,
      standingSummary: '2nd in NFC West',
    });
  });
  it('retains a lone home record without a standing', async () => {
    stubFetch({
      team: {
        id: '26',
        standingSummary: ' ',
        record: { items: [{ type: 'home', summary: '6-2' }] },
      },
    });
    await expect(
      svc.getTeamDetail('football', 'nfl', '26', createMockContext()),
    ).resolves.toMatchObject({
      record: { overall: null, home: '6-2', road: null },
      standingSummary: null,
    });
  });
  it('preserves missing team and empty roster behavior', async () => {
    stubFetch({});
    await expect(
      svc.getTeamDetail('football', 'nfl', '26', createMockContext()),
    ).resolves.toBeNull();
    await expect(svc.getTeamRoster('football', 'nfl', '26', createMockContext())).resolves.toEqual(
      [],
    );
  });

  it('preserves non-NHL published record summaries verbatim including NFL ties and soccer draws', async () => {
    stubFetch({
      team: {
        id: '33',
        displayName: 'Baltimore Ravens',
        standingSummary: '12th in American Football Conference',
        record: {
          items: [
            {
              type: 'total',
              summary: '4-9-1',
              stats: [
                { name: 'wins', value: 4 },
                { name: 'losses', value: 9 },
                { name: 'ties', value: 1 },
                { name: 'OTLosses', value: 1 },
                { name: 'otLosses', value: 99 },
              ],
            },
            {
              type: 'home',
              summary: '1-5',
              stats: [
                { name: 'wins', value: 1 },
                { name: 'losses', value: 5 },
                { name: 'ties', value: 0 },
                { name: 'OTLosses', value: 0 },
              ],
            },
            {
              type: 'road',
              summary: '3-4-1',
              stats: [
                { name: 'wins', value: 3 },
                { name: 'losses', value: 4 },
                { name: 'ties', value: 1 },
                { name: 'OTLosses', value: 1 },
              ],
            },
          ],
        },
      },
    });
    await expect(
      svc.getTeamDetail('football', 'nfl', '33', createMockContext()),
    ).resolves.toMatchObject({
      record: { overall: '4-9-1', home: '1-5', road: '3-4-1' },
    });

    stubFetch({
      team: {
        id: '359',
        displayName: 'Arsenal',
        record: {
          items: [
            {
              type: 'total',
              summary: '11-4-1',
              stats: [
                { name: 'wins', value: 11 },
                { name: 'losses', value: 1 },
                { name: 'ties', value: 4 },
              ],
            },
          ],
        },
      },
    });
    await expect(
      svc.getTeamDetail('soccer', 'eng.1', '359', createMockContext()),
    ).resolves.toMatchObject({
      record: { overall: '11-4-1', home: null, road: null },
    });
  });

  it('formats NHL W-L-OTL records from item stats including zero OTL and shootout losses', async () => {
    stubFetch({
      team: {
        id: '124292',
        displayName: 'Seattle Kraken',
        standingSummary: '12th in Western Conference',
        record: {
          items: [
            {
              type: 'total',
              description: 'Overall Record',
              summary: '15-14',
              stats: [
                { name: 'losses', value: 14 },
                { name: 'points', value: 37 },
                { name: 'gamesPlayed', value: 36 },
                { name: 'wins', value: 15 },
                { name: 'ties', value: 0 },
                { name: 'otLosses', value: 7 },
                { name: 'shootoutLosses', value: 0 },
              ],
            },
          ],
        },
      },
    });
    await expect(
      svc.getTeamDetail('hockey', 'nhl', '124292', createMockContext()),
    ).resolves.toMatchObject({
      record: { overall: '15-14-7', home: null, road: null },
      standingSummary: '12th in Western Conference',
    });

    stubFetch({
      team: {
        id: '11',
        displayName: 'New Jersey Devils',
        standingSummary: '2nd in Eastern Conference',
        record: {
          items: [
            {
              type: 'total',
              description: 'Overall Record',
              summary: '27-11',
              stats: [
                { name: 'wins', value: 27 },
                { name: 'losses', value: 11 },
                { name: 'otLosses', value: 0 },
                { name: 'shootoutLosses', value: 0 },
              ],
            },
          ],
        },
      },
    });
    await expect(
      svc.getTeamDetail('hockey', 'nhl', '11', createMockContext()),
    ).resolves.toMatchObject({
      record: { overall: '27-11-0', home: null, road: null },
    });

    stubFetch({
      team: {
        id: '2',
        displayName: 'Buffalo Sabres',
        record: {
          items: [
            {
              type: 'total',
              summary: '19-13',
              stats: [
                { name: 'wins', value: 19 },
                { name: 'losses', value: 13 },
                { name: 'otLosses', value: 5 },
                { name: 'shootoutLosses', value: 2 },
              ],
            },
          ],
        },
      },
    });
    await expect(
      svc.getTeamDetail('hockey', 'nhl', '2', createMockContext()),
    ).resolves.toMatchObject({
      record: { overall: '19-13-5', home: null, road: null },
    });
  });

  it('formats NHL home and road items when present and tolerates malformed sibling stats', async () => {
    stubFetch({
      team: {
        id: '124292',
        record: {
          items: [
            {
              type: 'total',
              summary: '15-14',
              stats: [
                null,
                { name: 42, value: 'bad' },
                { name: 'wins', value: 15 },
                { name: 'losses', value: 14 },
                { name: 'otLosses', value: 7 },
              ],
            },
            {
              type: 'home',
              summary: '9-6',
              stats: [
                { name: 'wins', value: 9 },
                { name: 'losses', value: 6 },
                { name: 'otLosses', value: 2 },
              ],
            },
            {
              type: 'road',
              summary: '6-8',
              stats: [
                { name: 'wins', value: 6 },
                { name: 'losses', value: 8 },
              ],
            },
          ],
        },
      },
    });
    await expect(
      svc.getTeamDetail('hockey', 'nhl', '124292', createMockContext()),
    ).resolves.toMatchObject({
      record: { overall: '15-14-7', home: '9-6-2', road: '6-8' },
    });
  });

  it.each([
    ['missing stats', undefined],
    [
      'partial stats without otLosses',
      [
        { name: 'wins', value: 15 },
        { name: 'losses', value: 14 },
      ],
    ],
    [
      'negative otLosses',
      [
        { name: 'wins', value: 15 },
        { name: 'losses', value: 14 },
        { name: 'otLosses', value: -1 },
      ],
    ],
    [
      'float otLosses',
      [
        { name: 'wins', value: 15 },
        { name: 'losses', value: 14 },
        { name: 'otLosses', value: 1.5 },
      ],
    ],
    [
      'string otLosses',
      [
        { name: 'wins', value: 15 },
        { name: 'losses', value: 14 },
        { name: 'otLosses', value: '7' },
      ],
    ],
    ['non-array stats', 'malformed'],
    ['null stats', null],
  ])('falls back to NHL summary without fabricating 0 on %s', async (_label, stats) => {
    stubFetch({
      team: {
        id: '124292',
        record: { items: [{ type: 'total', summary: '15-14', stats }] },
      },
    });
    await expect(
      svc.getTeamDetail('hockey', 'nhl', '124292', createMockContext()),
    ).resolves.toMatchObject({
      record: { overall: '15-14', home: null, road: null },
    });
  });

  it('returns null for NHL when both stats are incomplete and summary is blank', async () => {
    stubFetch({
      team: {
        id: '124292',
        record: {
          items: [
            {
              type: 'total',
              summary: '  ',
              stats: [{ name: 'wins', value: 15 }],
            },
          ],
        },
      },
    });
    await expect(
      svc.getTeamDetail('hockey', 'nhl', '124292', createMockContext()),
    ).resolves.toMatchObject({
      record: null,
    });
  });

  it('builds NHL 0-0-0 and recovers from blank summary when stats are complete', async () => {
    stubFetch({
      team: {
        id: '124292',
        record: {
          items: [
            {
              type: 'total',
              summary: '',
              stats: [
                { name: 'wins', value: 0 },
                { name: 'losses', value: 0 },
                { name: 'otLosses', value: 0 },
              ],
            },
          ],
        },
      },
    });
    await expect(
      svc.getTeamDetail('hockey', 'nhl', '124292', createMockContext()),
    ).resolves.toMatchObject({
      record: { overall: '0-0-0', home: null, road: null },
    });
  });
});

describe('EspnService standings', () => {
  it('uses unsplit group seeds with stable ties and unknown positions last through nested groups', async () => {
    const rows = [9, 1, 1, null, 0, 2.5].map((rank, index) => ({
      team: { id: String(index), displayName: `Team ${index}` },
      stats: [
        { name: 'playoffSeed', type: 'playoffseed', value: rank },
        { name: 'playoffSeed', type: 'homerecord_playoffseed', value: 99 },
      ],
    }));
    stubFetch({
      children: [{ name: 'Parent', children: [{ name: 'Group', standings: { entries: rows } }] }],
    });
    const result = await new EspnService().getStandings(
      'basketball',
      'mens-college-basketball',
      null,
      createMockContext(),
    );
    expect(result.map((s) => [s.team.id, s.rank, s.group])).toEqual([
      ['espn:1', 1, 'Group'],
      ['espn:2', 1, 'Group'],
      ['espn:0', 9, 'Group'],
      ['espn:3', null, 'Group'],
      ['espn:4', null, 'Group'],
      ['espn:5', null, 'Group'],
    ]);
  });
  const svc = new EspnService();
  const entry = {
    team: { id: '1', displayName: 'Team', abbreviation: 'T' },
    stats: [
      { name: 'wins', type: 'wins', value: 5 },
      { name: 'losses', type: 'losses', value: 1 },
    ],
  };
  it('keeps the NBA record independent of scoring and split stats', async () => {
    stubFetch({
      standings: {
        entries: [
          {
            ...entry,
            stats: [
              ...entry.stats,
              { name: 'points', value: 19 },
              { name: 'differential', value: 8.2 },
              { name: 'losses', type: 'home_losses', value: 0 },
            ],
          },
        ],
      },
    });
    const rows = await svc.getStandings('basketball', 'nba', null, createMockContext());
    expect(rows).toMatchObject([{ wins: 5, losses: 1, points: null }]);
  });
  it('reads only overall scoring totals and the displayed clincher across nested groups', async () => {
    const stats = [
      { name: 'pointsFor', value: 9657, displayValue: '9,657' },
      { name: 'pointsAgainst', value: 8988 },
      { name: 'pointDifferential', value: 669, displayValue: '+669' },
      { name: 'differential', value: 8.2 },
      { name: 'clincher', value: 3, displayValue: 'xp' },
      { name: 'pointDifferential', type: 'home_pointdifferential', value: 0 },
      { name: 'gamesPlayed', type: 'homerecord_gamesplayed', value: 41 },
    ];
    const entries = [
      { ...entry, stats },
      {
        ...entry,
        stats: [
          { name: 'gamesPlayed', value: 0 },
          { name: 'pointDifferential', displayValue: '-216' },
          { name: 'clincher', displayValue: '*' },
        ],
      },
      {
        ...entry,
        stats: [
          { name: 'pointsFor', displayValue: '' },
          { name: 'clincher', value: 3 },
          { name: 'differential', value: 2.5 },
        ],
      },
    ];
    stubFetch({ children: [{ children: [{ standings: { entries } }] }] });
    const rows = await svc.getStandings('basketball', 'nba', null, createMockContext());
    expect(rows).toMatchObject([
      {
        gamesPlayed: null,
        pointsFor: 9657,
        pointsAgainst: 8988,
        pointDifferential: 669,
        clincher: 'xp',
        points: null,
      },
      {
        gamesPlayed: 0,
        pointsFor: null,
        pointsAgainst: null,
        pointDifferential: -216,
        clincher: '*',
      },
      {
        gamesPlayed: null,
        pointsFor: null,
        pointsAgainst: null,
        pointDifferential: null,
        clincher: null,
      },
    ]);
  });
  it('uses the provider default type and traverses nested ranking groups', async () => {
    vi.mocked(fetch).mockClear();
    stubFetch({
      season: { year: 2026 },
      children: [
        { name: 'Conference', children: [{ name: 'Division', standings: { entries: [entry] } }] },
      ],
    });
    await expect(
      svc.getStandings('football', 'college-football', '2026', createMockContext()),
    ).resolves.toMatchObject([{ group: 'Division', wins: 5 }]);
    const firstCall = vi.mocked(fetch).mock.calls[0];
    expect(firstCall).toBeDefined();
    if (!firstCall) throw new Error('Expected fetch call');
    expect(new URL(String(firstCall[0])).searchParams.has('type')).toBe(false);
  });
  it.each([
    {},
    { season: { year: 2025 } },
    { children: [{ standings: { season: 2025, entries: [entry] } }] },
  ])('refuses unverified or mismatched explicit seasons %j', async (metadata) => {
    stubFetch({ children: [{ standings: { entries: [entry] } }], ...metadata });
    await expect(svc.getStandings('football', 'nfl', '1899', createMockContext())).resolves.toEqual(
      [],
    );
  });
  it('accepts a season verified only at group standings metadata', async () => {
    stubFetch({ children: [{ standings: { season: 2025, entries: [entry] } }] });
    await expect(
      svc.getStandings('football', 'nfl', '2025', createMockContext()),
    ).resolves.toHaveLength(1);
  });
  it('rejects conflicting nested seasons and an unverified sibling table', async () => {
    for (const sibling of [
      { standings: { season: 2025, entries: [entry] } },
      { standings: { entries: [entry] } },
    ]) {
      stubFetch({
        children: [{ children: [{ standings: { season: 2026, entries: [entry] } }, sibling] }],
      });
      await expect(
        svc.getStandings('football', 'college-football', '2026', createMockContext()),
      ).resolves.toEqual([]);
    }
    stubFetch({
      season: { year: 2025 },
      children: [{ standings: { season: 2026, entries: [entry] } }],
    });
    await expect(svc.getStandings('football', 'nfl', '2026', createMockContext())).resolves.toEqual(
      [],
    );
  });
  it('keeps overall stats, zero ties, group and NHL overtime losses', async () => {
    stubFetch({
      children: [
        {
          name: 'Eastern Conference',
          standings: {
            entries: [
              {
                ...entry,
                stats: [
                  ...entry.stats,
                  { name: 'wins', type: 'homerecord_wins', value: 2 },
                  { name: 'losses', type: 'awayrecord_losses', value: 0 },
                  { name: 'ties', type: 'ties', value: 0 },
                  { name: 'otLosses', value: 7 },
                  { name: 'points', value: 17 },
                ],
              },
            ],
          },
        },
      ],
    });
    await expect(
      svc.getStandings('hockey', 'nhl', null, createMockContext()),
    ).resolves.toMatchObject([
      { group: 'Eastern Conference', wins: 5, losses: 1, ties: 0, overtimeLosses: 7, points: 17 },
    ]);
  });
  it('uses the explicit overall record when college scalar losses are omitted', async () => {
    stubFetch({
      children: [
        {
          name: 'American Conference',
          standings: {
            entries: [
              {
                ...entry,
                stats: [
                  { name: 'wins', type: 'wins', value: 5 },
                  { name: 'overall', type: 'total', summary: '5-1', displayValue: '5-1' },
                  { name: 'Home', type: 'homerecord', summary: '3-0' },
                  { name: 'wins', type: 'homerecord_wins', value: 3 },
                ],
              },
            ],
          },
        },
      ],
    });
    await expect(
      svc.getStandings('football', 'college-football', null, createMockContext()),
    ).resolves.toMatchObject([{ wins: 5, losses: 1 }]);
  });
  it('omits NBA scoring points and keeps soccer zero points', async () => {
    stubFetch({
      children: [{ standings: { entries: [{ ...entry, stats: [{ name: 'points', value: 0 }] }] } }],
    });
    await expect(
      svc.getStandings('basketball', 'nba', null, createMockContext()),
    ).resolves.toMatchObject([{ points: null, overtimeLosses: null, group: null }]);
    await expect(
      svc.getStandings('soccer', 'eng.1', null, createMockContext()),
    ).resolves.toMatchObject([{ points: 0 }]);
  });
  it('preserves empty current standings', async () => {
    stubFetch({ children: [] });
    await expect(svc.getStandings('soccer', 'eng.1', null, createMockContext())).resolves.toEqual(
      [],
    );
  });
  it('normalizes available direct groups', async () => {
    stubFetch({ children: [{ standings: { entries: [entry] } }] });
    await expect(
      svc.getStandings('football', 'nfl', null, createMockContext()),
    ).resolves.toMatchObject([{ wins: 5, losses: 1 }]);
  });
});
