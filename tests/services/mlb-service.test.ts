/**
 * @fileoverview Unit tests for MLB StatsAPI schedule acquisition and normalization.
 * @module tests/services/mlb-service.test
 */

import { createMockContext } from '@cyanheads/mcp-ts-core/testing';
import { describe, expect, it, vi } from 'vitest';

vi.stubGlobal('fetch', vi.fn());

import { MlbService } from '@/services/mlb/mlb-service.js';

describe('MlbService', () => {
  it.each([
    { past: true, future: true, expected: ['2026'] },
    { past: false, future: true, expected: ['2026', '2025'] },
    { past: true, future: false, expected: ['2026', '2027'] },
    { past: false, future: false, expected: ['2026', '2025', '2027'] },
  ])('requests only missing season sides: $expected', async ({ past, future, expected }) => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-06-01T12:00:00Z'));
    try {
      const game = (
        gamePk: number,
        abstractGameState: string,
        detailedState: string,
        gameDate: string,
      ) => ({
        gamePk,
        status: { abstractGameState, detailedState },
        gameDate,
        gameType: 'R',
      });
      const early = '2026-06-01T11:59:00Z';
      const late = '2026-06-01T12:01:00Z';
      const games = [
        game(1, 'Final', 'Postponed', early),
        game(2, 'Live', 'In Progress', early),
        game(3, 'Preview', 'Scheduled', early),
        game(4, 'Final', 'Cancelled', early),
        { ...game(5, 'Final', 'Final', early), gameType: 'S' },
        { ...game(6, 'Preview', 'Scheduled', late), gameType: 'S' },
      ];
      if (past) games.push({ ...game(7, 'Final', 'Final', early), gameType: 'F' });
      if (future) games.push(game(8, 'Preview', 'Scheduled', late));
      const seasons: Array<string | null> = [];
      vi.mocked(fetch)
        .mockReset()
        .mockImplementation(async (input) => {
          const query = new URL(String(input)).searchParams;
          const season = query.get('season');
          seasons.push(season);
          return Response.json({ dates: season === '2026' ? [{ date: '2026-06-01', games }] : [] });
        });
      const result = await svc.getTeamSeasonSchedule(136, ctx, Date.now());
      expect(seasons).toEqual(expected);
      for (const [url] of vi.mocked(fetch).mock.calls) {
        expect(Object.fromEntries(new URL(String(url)).searchParams)).toMatchObject({
          sportId: '1',
          teamId: '136',
          gameType: 'R,F,D,L,W',
          hydrate: 'team,linescore',
        });
      }
      expect(result.games.map((g) => g.id)).toEqual([
        'mlb:1',
        'mlb:2',
        'mlb:3',
        'mlb:4',
        ...(past ? ['mlb:7'] : []),
        ...(future ? ['mlb:8'] : []),
      ]);
      expect(result.unavailableSeasons).toBeUndefined();
      if (!future) expect(result.scope).toContain('2027 (empty)');
    } finally {
      vi.useRealTimers();
    }
  });
  it('preserves valid division ranks and leaves invalid ranks unknown', async () => {
    vi.mocked(fetch)
      .mockReset()
      .mockImplementation(async (input) =>
        Response.json(
          String(input).includes('/standings?')
            ? {
                records: [
                  {
                    division: { name: 'West' },
                    teamRecords: ['2', '1', '1', null, '0', '3x', true, ['1'], 1.5].map(
                      (divisionRank, id) => ({
                        team: { id },
                        divisionRank,
                      }),
                    ),
                  },
                ],
              }
            : { teams: [] },
        ),
      );
    const rows = await new MlbService().getStandings('2025', createMockContext());
    expect(rows.map((s) => [s.team.id, s.rank])).toEqual([
      ['mlb:1', 1],
      ['mlb:2', 1],
      ['mlb:0', 2],
      ['mlb:3', null],
      ['mlb:4', null],
      ['mlb:5', null],
      ['mlb:6', null],
      ['mlb:7', null],
      ['mlb:8', null],
    ]);
  });
  const ctx = createMockContext();
  const svc = new MlbService();
  it('hydrates historical division names without a separate lookup', async () => {
    vi.mocked(fetch)
      .mockReset()
      .mockImplementation(async (input) => {
        const url = new URL(String(input));
        if (url.pathname.endsWith('/standings')) {
          return Response.json({
            records: [
              {
                division: { name: 'American League West', season: '1993' },
                teamRecords: [
                  {
                    team: { id: 117, name: 'Houston Astros' },
                    divisionRank: '1',
                    wins: 0,
                    losses: 0,
                  },
                ],
              },
            ],
          });
        }
        return Response.json({ teams: [{ id: 117, abbreviation: 'HOU' }] });
      });
    await expect(svc.getStandings('1993', ctx)).resolves.toMatchObject([
      {
        group: 'American League West',
        overtimeLosses: null,
        wins: 0,
        losses: 0,
        team: { abbreviation: 'HOU' },
      },
    ]);
    expect(fetch).toHaveBeenCalledTimes(2);
    const urls = vi.mocked(fetch).mock.calls.map(([input]) => new URL(String(input)));
    expect(
      urls.find((url) => url.pathname.endsWith('/standings'))?.searchParams.get('hydrate'),
    ).toBe('division,league');
    expect(urls.every((url) => url.searchParams.get('season') === '1993')).toBe(true);
  });
  it('keeps run totals, zeroes and literal clinch indicators distinct from missing stats', async () => {
    const teamRecords = [
      {
        gamesPlayed: 162,
        runsScored: 736,
        runsAllowed: 650,
        runDifferential: 86,
        clinchIndicator: 'z',
      },
      { gamesPlayed: 1, runsScored: 0, runsAllowed: 2, runDifferential: -2, clinchIndicator: 'w' },
      { gamesPlayed: 0, runsScored: '0', runsAllowed: 0, runDifferential: 0 },
      {
        gamesPlayed: ' ',
        runsScored: false,
        runsAllowed: -1,
        runDifferential: 'N/A',
        clinchIndicator: '',
      },
    ];
    vi.mocked(fetch)
      .mockReset()
      .mockImplementation(async (url) =>
        Response.json(
          String(url).includes('/standings?') ? { records: [{ teamRecords }] } : { teams: [] },
        ),
      );
    expect(await svc.getStandings('2026', ctx)).toMatchObject([
      {
        gamesPlayed: 162,
        pointsFor: 736,
        pointsAgainst: 650,
        pointDifferential: 86,
        clincher: 'z',
      },
      { gamesPlayed: 1, pointsFor: 0, pointsAgainst: 2, pointDifferential: -2, clincher: 'w' },
      { gamesPlayed: 0, pointsFor: 0, pointsAgainst: 0, pointDifferential: 0, clincher: null },
      {
        gamesPlayed: null,
        pointsFor: null,
        pointsAgainst: null,
        pointDifferential: null,
        clincher: null,
      },
    ]);
  });
  it('preserves empty standings', async () => {
    vi.mocked(fetch)
      .mockReset()
      .mockImplementation(async () => Response.json({}));
    await expect(svc.getStandings('2025', ctx)).resolves.toEqual([]);
  });

  it('preserves both bounds in a range schedule request', async () => {
    vi.mocked(fetch).mockResolvedValueOnce(Response.json({ dates: [] }));

    const games = await svc.getScheduleRange('2026-07-04', '2026-07-05', ctx);

    expect(games).toEqual([]);
    expect(fetch).toHaveBeenCalledWith(
      'https://statsapi.mlb.com/api/v1/schedule?sportId=1&hydrate=team,linescore,decisions&startDate=2026-07-04&endDate=2026-07-05',
      expect.objectContaining({ signal: expect.any(AbortSignal) }),
    );
  });

  it('retries failed range requests through the shared fetch path', async () => {
    vi.useFakeTimers();
    vi.mocked(fetch)
      .mockReset()
      .mockImplementation(async () => new Response('unavailable', { status: 503 }));

    try {
      const rejection = expect(
        svc.getScheduleRange('2026-07-04', '2026-07-05', ctx),
      ).rejects.toThrow('failed after 4 attempts');
      await vi.runAllTimersAsync();
      await rejection;
      expect(fetch).toHaveBeenCalledTimes(4);
    } finally {
      vi.useRealTimers();
    }
  });
});
