/**
 * @fileoverview Tests for sports_get_schedule tool.
 * @module tests/tools/sports-get-schedule.tool.test
 */

import { createMockContext, runToolContract } from '@cyanheads/mcp-ts-core/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { NormalizedGame, NormalizedTeam } from '@/services/types.js';

vi.mock('@/services/espn/espn-service.js', () => ({
  getEspnService: vi.fn(),
}));
vi.mock('@/services/mlb/mlb-service.js', () => ({
  getMlbService: vi.fn(),
}));

import { sportsGetSchedule } from '@/mcp-server/tools/definitions/sports-get-schedule.tool.js';
import { getEspnService } from '@/services/espn/espn-service.js';
import { getMlbService } from '@/services/mlb/mlb-service.js';
import { firstText, structured as structuredObject } from '../helpers/tool-result.js';

function makeGame(overrides: Partial<NormalizedGame> = {}): NormalizedGame {
  return {
    id: 'espn:500',
    shortName: 'SEA @ DAL',
    homeTeam: { id: 'espn:6', name: 'Dallas Cowboys', abbreviation: 'DAL', score: null },
    awayTeam: { id: 'espn:26', name: 'Seattle Seahawks', abbreviation: 'SEA', score: null },
    status: 'scheduled',
    statusDetail: null,
    period: null,
    clock: null,
    startTimeUtc: '2026-09-01T18:00:00Z',
    venue: 'AT&T Stadium',
    source: 'espn',
    ...overrides,
  };
}

function makeTeam(overrides: Partial<NormalizedTeam> = {}): NormalizedTeam {
  return {
    id: 'espn:26',
    espnId: '26',
    mlbId: null,
    tsdbId: null,
    name: 'Seahawks',
    abbreviation: 'SEA',
    location: 'Seattle',
    displayName: 'Seattle Seahawks',
    league: 'nfl',
    logoUrl: null,
    venueId: null,
    venueName: null,
    source: 'espn',
    ...overrides,
  };
}

describe('sportsGetSchedule', () => {
  const mockEspnSvc = {
    getTeams: vi.fn(),
    getTeamSchedule: vi.fn(),
    getScoreboard: vi.fn(),
    getScoreboardRange: vi.fn(),
  };
  const mockMlbSvc = {
    getTeams: vi.fn(),
    getTeamSeasonSchedule: vi.fn(),
    getSchedule: vi.fn(),
    getScheduleRange: vi.fn(),
  };

  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(getEspnService).mockReturnValue(
      mockEspnSvc as unknown as ReturnType<typeof getEspnService>,
    );
    vi.mocked(getMlbService).mockReturnValue(
      mockMlbSvc as unknown as ReturnType<typeof getMlbService>,
    );
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it.each(['2026/09/01', 'September 1, 2026', '2026-9-1'])(
    'rejects an invalid date boundary %j',
    (date_from) => {
      expect(sportsGetSchedule.input.safeParse({ league: 'nfl', date_from }).success).toBe(false);
    },
  );

  it('returns league-wide ESPN scoreboard when no team_name given', async () => {
    const game = makeGame();
    mockEspnSvc.getScoreboard.mockResolvedValue([game]);

    const ctx = createMockContext({ errors: sportsGetSchedule.errors });
    const input = sportsGetSchedule.input.parse({ league: 'nfl' });
    const result = await sportsGetSchedule.handler(input, ctx);

    expect(result.games).toHaveLength(1);
    expect(result.league).toBe('nfl');
    expect(mockEspnSvc.getScoreboard).toHaveBeenCalledWith('football', 'nfl', null, ctx);
    expect(mockEspnSvc.getScoreboardRange).not.toHaveBeenCalled();
  });

  it('filters to team schedule when team_name given (ESPN path)', async () => {
    const team = makeTeam();
    const game = makeGame();
    mockEspnSvc.getTeams.mockResolvedValue([team]);
    mockEspnSvc.getTeamSchedule.mockResolvedValue([game]);

    const ctx = createMockContext({ errors: sportsGetSchedule.errors });
    const input = sportsGetSchedule.input.parse({ league: 'nfl', team_name: 'Seahawks' });
    const result = await sportsGetSchedule.handler(input, ctx);

    expect(result.games).toHaveLength(1);
    expect(result.teamFilter).toBe('Seahawks');
    expect(mockEspnSvc.getTeamSchedule).toHaveBeenCalledWith('football', 'nfl', '26', null, ctx);
  });

  it('throws team_not_found when no ESPN team matches', async () => {
    mockEspnSvc.getTeams.mockResolvedValue([makeTeam()]);

    const ctx = createMockContext({ errors: sportsGetSchedule.errors });
    const input = sportsGetSchedule.input.parse({ league: 'nfl', team_name: 'NOMATCH' });

    await expect(sportsGetSchedule.handler(input, ctx)).rejects.toMatchObject({
      data: { reason: 'team_not_found' },
    });
  });

  it('trusts acquired provider-day membership rather than UTC date filtering', async () => {
    const lateGame = makeGame({ id: 'espn:501', startTimeUtc: '2026-09-02T01:00:00Z' });
    mockEspnSvc.getScoreboardRange.mockResolvedValue([lateGame]);

    const ctx = createMockContext({ errors: sportsGetSchedule.errors });
    const input = sportsGetSchedule.input.parse({
      league: 'nfl',
      date_from: '2026-09-01',
      date_to: '2026-09-01',
    });
    const result = await sportsGetSchedule.handler(input, ctx);

    expect(result.games).toHaveLength(1);
    const [first] = result.games;
    expect(first).toBeDefined();
    if (!first) throw new Error('Expected game');
    expect(first.id).toBe('espn:501');
    expect(result.dateFrom).toBe('2026-09-01');
    expect(result.dateTo).toBe('2026-09-01');
  });

  it('fetches and formats an ESPN league-wide paired date range', async () => {
    const game = makeGame({ startTimeUtc: '2026-09-02T18:00:00Z' });
    mockEspnSvc.getScoreboardRange.mockResolvedValue([game]);

    const ctx = createMockContext({ errors: sportsGetSchedule.errors });
    const input = sportsGetSchedule.input.parse({
      league: 'nfl',
      date_from: '2026-09-01',
      date_to: '2026-09-30',
    });
    const result = await sportsGetSchedule.handler(input, ctx);

    expect(mockEspnSvc.getScoreboardRange).toHaveBeenCalledWith(
      'football',
      'nfl',
      '2026-09-01',
      '2026-09-07',
      ctx,
    );
    expect(mockEspnSvc.getScoreboard).not.toHaveBeenCalled();
    expect(result.games).toEqual([game]);
    expect(result.totalReturned).toBe(1);
    expect(firstText(sportsGetSchedule.format!(result))).toContain('SEA @ DAL');
  });

  it('returns an empty ESPN paired date range through both output paths', async () => {
    mockEspnSvc.getScoreboardRange.mockResolvedValue([]);

    const ctx = createMockContext({ errors: sportsGetSchedule.errors });
    const input = sportsGetSchedule.input.parse({
      league: 'nfl',
      date_from: '2026-09-01',
      date_to: '2026-09-30',
    });
    const result = await sportsGetSchedule.handler(input, ctx);

    expect(result.games).toEqual([]);
    expect(result.totalReturned).toBe(0);
    expect(firstText(sportsGetSchedule.format!(result))).toContain('_0 games_');
  });

  it.each([{ date_from: '2026-09-01' }, { date_to: '2026-09-30' }])(
    'fetches the single provider day for a one-sided range $date_from $date_to',
    async (bounds) => {
      mockEspnSvc.getScoreboardRange.mockResolvedValue([]);

      const ctx = createMockContext({ errors: sportsGetSchedule.errors });
      const input = sportsGetSchedule.input.parse({ league: 'nfl', ...bounds });
      await sportsGetSchedule.handler(input, ctx);

      const date = bounds.date_from ?? bounds.date_to;
      expect(mockEspnSvc.getScoreboardRange).toHaveBeenCalledWith(
        'football',
        'nfl',
        date,
        date,
        ctx,
      );
      expect(mockEspnSvc.getScoreboard).not.toHaveBeenCalled();
    },
  );

  it('routes MLB without team_name to mlb service today schedule', async () => {
    mockMlbSvc.getSchedule.mockResolvedValue([]);

    const ctx = createMockContext({ errors: sportsGetSchedule.errors });
    const input = sportsGetSchedule.input.parse({ league: 'mlb' });
    const result = await sportsGetSchedule.handler(input, ctx);

    expect(mockMlbSvc.getSchedule).toHaveBeenCalledWith(null, ctx);
    expect(mockMlbSvc.getScheduleRange).not.toHaveBeenCalled();
    expect(result.games).toHaveLength(0);
  });

  it('clamps a multi-season MLB schedule page and keeps the season scope with continuation', async () => {
    mockMlbSvc.getTeams.mockResolvedValue([makeTeam({ mlbId: 136, abbreviation: 'SEA' })]);
    mockMlbSvc.getTeamSeasonSchedule.mockResolvedValue({
      scope: 'MLB regular season and postseason: 2026, 2027.',
      games: Array.from({ length: 201 }, (_, i) =>
        makeGame({ id: `mlb:${i + 100}`, source: 'mlbstats' }),
      ),
    });
    const result = await runToolContract(sportsGetSchedule, {
      league: 'mlb',
      team_name: 'SEA',
      limit: 300,
      offset: 0,
    });
    expect(result.structuredContent).toMatchObject({
      effectiveLimit: 200,
      totalReturned: 200,
      availableGames: 201,
      nextOffset: 200,
    });
    for (const value of ['2026, 2027', 'clamped', 'nextOffset', 'mlb:299'])
      expect(JSON.stringify(result.content)).toContain(value);
    expect(JSON.stringify(result.content)).not.toContain('mlb:300');
  });

  it('fetches an MLB league-wide paired date range', async () => {
    const game = makeGame({
      id: 'mlb:1',
      source: 'mlbstats',
      startTimeUtc: '2026-07-04T18:00:00Z',
    });
    mockMlbSvc.getSchedule.mockResolvedValue([]);
    mockMlbSvc.getScheduleRange.mockResolvedValue([game]);

    const ctx = createMockContext({ errors: sportsGetSchedule.errors });
    const input = sportsGetSchedule.input.parse({
      league: 'mlb',
      date_from: '2026-07-04',
      date_to: '2026-07-05',
    });
    const result = await sportsGetSchedule.handler(input, ctx);

    expect(mockMlbSvc.getScheduleRange).toHaveBeenCalledWith('2026-07-04', '2026-07-05', ctx);
    expect(mockMlbSvc.getSchedule).not.toHaveBeenCalled();
    expect(result.games).toEqual([game]);
    expect(firstText(sportsGetSchedule.format!(result))).toContain('mlb:1');
  });

  it('retains late MLB games assigned to the requested provider date', async () => {
    const lateGame = makeGame({
      id: 'mlb:late',
      source: 'mlbstats',
      startTimeUtc: '2025-07-05T02:05:00Z',
    });
    mockMlbSvc.getScheduleRange.mockResolvedValue([lateGame]);

    const ctx = createMockContext({ errors: sportsGetSchedule.errors });
    const input = sportsGetSchedule.input.parse({
      league: 'mlb',
      date_from: '2025-07-04',
      date_to: '2025-07-04',
    });
    const result = await sportsGetSchedule.handler(input, ctx);

    expect(result.games).toEqual([lateGame]);
    expect(firstText(sportsGetSchedule.format!(result))).toContain('mlb:late');
  });

  it('formats output completely', () => {
    const result = {
      games: [makeGame({ status: 'final', period: 4, clock: '0:00' })],
      league: 'nfl',
      teamFilter: 'Seahawks',
      totalReturned: 1,
    };
    const blocks = sportsGetSchedule.format!(result);
    const text = firstText(blocks);
    expect(text).toContain('espn:500');
    expect(text).toContain('SEA');
    expect(text).toContain('DAL');
    expect(text).toContain('final');
    expect(text).toContain('espn');
  });

  it('carries team_not_found recovery on both client surfaces', async () => {
    mockEspnSvc.getTeams.mockResolvedValue([]);
    const result = await runToolContract(sportsGetSchedule, {
      league: 'nfl',
      team_name: 'Missing',
    });
    expect(result.structuredContent).toMatchObject({
      error: {
        data: {
          reason: 'team_not_found',
          recovery: { hint: expect.stringContaining('sports_find_team') },
        },
      },
    });
    expect(JSON.stringify(result.content)).toContain('Recovery:');
  });

  it.each([{ date_from: '2026-09-01' }, { date_to: '2026-09-30' }])(
    'fetches the single MLB provider day for one-sided bounds %j',
    async (bounds) => {
      mockMlbSvc.getScheduleRange.mockResolvedValue([]);
      const ctx = createMockContext({ errors: sportsGetSchedule.errors });
      await sportsGetSchedule.handler(
        sportsGetSchedule.input.parse({ league: 'mlb', ...bounds }),
        ctx,
      );
      const date = bounds.date_from ?? bounds.date_to;
      expect(mockMlbSvc.getScheduleRange).toHaveBeenCalledWith(date, date, ctx);
      expect(mockMlbSvc.getSchedule).not.toHaveBeenCalled();
    },
  );

  it('treats a blank optional team name as an unfiltered schedule', async () => {
    mockEspnSvc.getScoreboard.mockResolvedValue([]);
    const ctx = createMockContext({ errors: sportsGetSchedule.errors });
    const result = await sportsGetSchedule.handler(
      sportsGetSchedule.input.parse({ league: 'nfl', team_name: '' }),
      ctx,
    );
    expect(mockEspnSvc.getScoreboard).toHaveBeenCalledWith('football', 'nfl', null, ctx);
    expect(result.teamFilter).toBeUndefined();
  });

  describe('undated schedule anchoring and continuation (#54)', () => {
    interface ScheduleStructured {
      effectiveLimit?: number;
      games?: Array<{ id: string }>;
      nextOffset?: number;
      notice?: string;
      offset?: number;
      totalReturned?: number;
    }

    function structured(result: { structuredContent?: unknown }): ScheduleStructured {
      return structuredObject<ScheduleStructured>(result);
    }

    function makeMariners(): NormalizedTeam {
      return makeTeam({
        id: 'mlb:136',
        espnId: null,
        mlbId: 136,
        name: 'Mariners',
        abbreviation: 'SEA',
        location: 'Seattle',
        displayName: 'Seattle Mariners',
        league: 'mlb',
        source: 'mlbstats',
      });
    }

    function makeSeasonGames(
      count: number,
      opts: {
        idPrefix?: string;
        source?: 'mlbstats' | 'espn';
        startMs: number;
        stepMs?: number;
        statusAt?: (index: number) => NormalizedGame['status'];
        idAt?: (index: number) => string;
      },
    ): NormalizedGame[] {
      const stepMs = opts.stepMs ?? 86_400_000;
      const source = opts.source ?? 'mlbstats';
      const idPrefix = opts.idPrefix ?? (source === 'mlbstats' ? 'mlb' : 'espn');
      return Array.from({ length: count }, (_, index) => {
        const startIso = new Date(opts.startMs + index * stepMs)
          .toISOString()
          .replace('.000Z', 'Z');
        return makeGame({
          id: opts.idAt?.(index) ?? `${idPrefix}:${String(index).padStart(4, '0')}`,
          source,
          providerDate: startIso.slice(0, 10),
          startTimeUtc: startIso,
          status: opts.statusAt?.(index) ?? 'scheduled',
        });
      });
    }

    it('keeps dated team schedules anchored at offset 0 with dated continuation wording', async () => {
      vi.useFakeTimers({ toFake: ['Date'] });
      vi.setSystemTime(new Date('2026-08-15T18:00:00Z'));
      mockEspnSvc.getTeams.mockResolvedValue([makeTeam()]);
      mockEspnSvc.getScoreboardRange.mockResolvedValue(
        makeSeasonGames(25, {
          source: 'espn',
          startMs: Date.parse('2026-08-01T18:00:00Z'),
          statusAt: (i) => (i < 20 ? 'final' : 'scheduled'),
        }),
      );

      const result = await runToolContract(sportsGetSchedule, {
        league: 'nfl',
        team_name: 'Seahawks',
        date_from: '2026-08-01',
        date_to: '2026-08-07',
        limit: 10,
      });

      expect(result.structuredContent).toMatchObject({
        offset: 0,
        totalReturned: 10,
        availableGames: 25,
        nextOffset: 10,
        truncated: true,
        notice:
          'Continue with nextOffset and the original date_from/date_to. Finish game pages before advancing dates.',
      });
    });

    it('keeps undated league-wide scoreboards at offset 0 with undated continuation notice', async () => {
      vi.useFakeTimers({ toFake: ['Date'] });
      vi.setSystemTime(new Date('2026-08-15T18:00:00Z'));
      mockEspnSvc.getScoreboard.mockResolvedValue(
        makeSeasonGames(25, {
          source: 'espn',
          startMs: Date.parse('2026-08-01T18:00:00Z'),
          statusAt: (i) => (i < 20 ? 'final' : 'scheduled'),
        }),
      );

      const result = await runToolContract(sportsGetSchedule, {
        league: 'nfl',
        limit: 10,
      });

      expect(result.structuredContent).toMatchObject({
        offset: 0,
        totalReturned: 10,
        availableGames: 25,
        nextOffset: 10,
        truncated: true,
      });
      const notice = structured(result).notice ?? '';
      expect(notice).toContain('nextOffset');
      expect(notice).toContain('league');
      expect(notice).not.toContain('team_name');
      expect(notice).not.toContain('date_from');
      expect(notice).not.toContain('date_to');
      expect(notice).not.toContain('advancing dates');
      expect(notice).not.toContain('offset: 0');
      expect(JSON.stringify(result.content)).toContain(notice);
    });

    it('anchors a mid-season 162-game MLB team schedule around today and surfaces notice even when not truncated', async () => {
      vi.useFakeTimers({ toFake: ['Date'] });
      vi.setSystemTime(new Date('2026-08-15T18:00:00Z'));
      mockMlbSvc.getTeams.mockResolvedValue([makeMariners()]);
      const games = makeSeasonGames(162, {
        startMs: Date.parse('2026-03-27T02:10:00Z'),
        stepMs: Math.floor(
          (Date.parse('2026-09-27T19:10:00Z') - Date.parse('2026-03-27T02:10:00Z')) / 161,
        ),
        statusAt: (i) => (i < 123 ? 'final' : 'scheduled'),
        idAt: (i) =>
          i === 0
            ? 'mlb:823163'
            : i === 99
              ? 'mlb:823113'
              : i === 123
                ? 'mlb:824157'
                : i === 161
                  ? 'mlb:823084'
                  : `mlb:2026-${String(i).padStart(3, '0')}`,
      });
      games[123] = {
        ...games[123]!,
        providerDate: '2026-08-15',
        startTimeUtc: '2026-08-15T23:10:00Z',
        status: 'scheduled',
      };
      mockMlbSvc.getTeamSeasonSchedule.mockResolvedValue({
        scope: 'MLB regular season and postseason: 2026.',
        games,
      });

      const result = await runToolContract(sportsGetSchedule, {
        league: 'mlb',
        team_name: 'Seattle Mariners',
      });

      const body = structured(result);
      expect(result.structuredContent).toMatchObject({
        availableGames: 162,
        effectiveLimit: 100,
        offset: 62,
        totalReturned: 100,
        truncated: false,
      });
      expect(body.nextOffset).toBeUndefined();
      const returnedIds = (body.games ?? []).map((g) => g.id);
      expect(returnedIds).toContain('mlb:824157');
      expect(returnedIds).toContain('mlb:823084');
      expect(returnedIds).not.toContain('mlb:823163');
      const notice = body.notice ?? '';
      expect(notice).toContain('offset 62');
      expect(notice).toContain('offset: 0');
      expect(notice).not.toContain('date_from');
      expect(notice).not.toContain('date_to');
      const text = JSON.stringify(result.content);
      expect(text).toContain('mlb:824157');
      expect(text).toContain('offset 62');
      expect(text).toContain('offset: 0');
    });

    it('anchors an off-season two-season 324-game MLB schedule at index 148 with combined undated notice', async () => {
      vi.useFakeTimers({ toFake: ['Date'] });
      vi.setSystemTime(new Date('2026-12-26T18:00:00Z'));
      mockMlbSvc.getTeams.mockResolvedValue([makeMariners()]);
      const games2026 = makeSeasonGames(162, {
        startMs: Date.parse('2026-03-27T02:10:00Z'),
        statusAt: () => 'final',
        idAt: (i) => (i === 161 ? 'mlb:823084' : `mlb:26-${String(i).padStart(3, '0')}`),
      });
      const games2027 = makeSeasonGames(162, {
        startMs: Date.parse('2027-03-25T00:10:00Z'),
        statusAt: () => 'scheduled',
        idAt: (i) => (i === 0 ? 'mlb:852583' : `mlb:27-${String(i).padStart(3, '0')}`),
      });
      mockMlbSvc.getTeamSeasonSchedule.mockResolvedValue({
        scope: 'MLB regular season and postseason: 2026, 2027.',
        games: [...games2026, ...games2027],
      });

      const result = await runToolContract(sportsGetSchedule, {
        league: 'mlb',
        team_name: 'Seattle Mariners',
      });

      const body = structured(result);
      expect(result.structuredContent).toMatchObject({
        availableGames: 324,
        effectiveLimit: 100,
        offset: 148,
        totalReturned: 100,
        truncated: true,
        nextOffset: 248,
      });
      const returnedIds = (body.games ?? []).map((g) => g.id);
      expect(returnedIds[0]).toBe('mlb:26-148');
      expect(returnedIds[13]).toBe('mlb:823084');
      expect(returnedIds[14]).toBe('mlb:852583');
      const notice = body.notice ?? '';
      expect(notice).toContain('offset 148');
      expect(notice).toContain('offset: 0');
      expect(notice).toContain('nextOffset');
      expect(notice).toContain('team_name');
      expect(notice).not.toContain('date_from');
      expect(notice).not.toContain('date_to');
      expect(notice).not.toContain('advancing dates');
      const text = JSON.stringify(result.content);
      expect(text).toContain('mlb:823084');
      expect(text).toContain('mlb:852583');
      expect(text).toContain(notice);
    });

    it('anchors at the season tail when next season is unpublished (no live or future games)', async () => {
      vi.useFakeTimers({ toFake: ['Date'] });
      vi.setSystemTime(new Date('2026-11-15T18:00:00Z'));
      mockMlbSvc.getTeams.mockResolvedValue([makeMariners()]);
      const games = makeSeasonGames(162, {
        startMs: Date.parse('2026-03-27T02:10:00Z'),
        statusAt: () => 'final',
        idAt: (i) => (i === 161 ? 'mlb:823084' : `mlb:26-${String(i).padStart(3, '0')}`),
      });
      mockMlbSvc.getTeamSeasonSchedule.mockResolvedValue({
        scope: 'MLB regular season and postseason: 2026, 2027 (empty).',
        games,
      });

      const result = await runToolContract(sportsGetSchedule, {
        league: 'mlb',
        team_name: 'Seattle Mariners',
      });

      const body = structured(result);
      expect(result.structuredContent).toMatchObject({
        availableGames: 162,
        effectiveLimit: 100,
        offset: 62,
        totalReturned: 100,
        truncated: false,
      });
      expect(body.nextOffset).toBeUndefined();
      const returnedIds = (body.games ?? []).map((g) => g.id);
      expect(returnedIds.at(-1)).toBe('mlb:823084');
      const notice = body.notice ?? '';
      expect(notice).toContain('offset 62');
      expect(notice).toContain('offset: 0');
      expect(JSON.stringify(result.content)).toContain(notice);
    });

    it('anchors a preseason two-season 336-game MLB schedule around Opening Day', async () => {
      vi.useFakeTimers({ toFake: ['Date'] });
      vi.setSystemTime(new Date('2026-03-01T18:00:00Z'));
      mockMlbSvc.getTeams.mockResolvedValue([makeMariners()]);
      const games2025 = makeSeasonGames(174, {
        startMs: Date.parse('2025-03-28T02:10:00Z'),
        statusAt: () => 'final',
        idAt: (i) => (i === 173 ? 'mlb:813037' : `mlb:25-${String(i).padStart(3, '0')}`),
      });
      const games2026 = makeSeasonGames(162, {
        startMs: Date.parse('2026-03-27T02:10:00Z'),
        statusAt: () => 'scheduled',
        idAt: (i) => (i === 0 ? 'mlb:823163' : `mlb:26-${String(i).padStart(3, '0')}`),
      });
      mockMlbSvc.getTeamSeasonSchedule.mockResolvedValue({
        scope: 'MLB regular season and postseason: 2025, 2026.',
        games: [...games2025, ...games2026],
      });

      const result = await runToolContract(sportsGetSchedule, {
        league: 'mlb',
        team_name: 'Seattle Mariners',
      });

      expect(result.structuredContent).toMatchObject({
        availableGames: 336,
        effectiveLimit: 100,
        offset: 160,
        totalReturned: 100,
        truncated: true,
        nextOffset: 260,
      });
      const returnedIds = (structured(result).games ?? []).map((g) => g.id);
      expect(returnedIds[13]).toBe('mlb:813037');
      expect(returnedIds[14]).toBe('mlb:823163');
    });

    it('starts at offset 0 during Opening Week without anchor disclosure', async () => {
      vi.useFakeTimers({ toFake: ['Date'] });
      vi.setSystemTime(new Date('2026-04-04T18:00:00Z'));
      mockMlbSvc.getTeams.mockResolvedValue([makeMariners()]);
      const games = makeSeasonGames(162, {
        startMs: Date.parse('2026-03-27T02:10:00Z'),
        statusAt: (i) => (i < 8 ? 'final' : 'scheduled'),
      });
      mockMlbSvc.getTeamSeasonSchedule.mockResolvedValue({
        scope: 'MLB regular season and postseason: 2026.',
        games,
      });

      const result = await runToolContract(sportsGetSchedule, {
        league: 'mlb',
        team_name: 'Seattle Mariners',
      });

      expect(result.structuredContent).toMatchObject({
        offset: 0,
        totalReturned: 100,
        truncated: true,
        nextOffset: 100,
      });
      const notice = structured(result).notice ?? '';
      expect(notice).toContain('nextOffset');
      expect(notice).not.toContain('offset: 0');
      expect(notice).not.toContain('date_from');
    });

    it('anchors on an in-progress game even when its startTimeUtc is in the past', async () => {
      vi.useFakeTimers({ toFake: ['Date'] });
      vi.setSystemTime(new Date('2026-08-16T01:00:00Z'));
      mockMlbSvc.getTeams.mockResolvedValue([makeMariners()]);
      const games = makeSeasonGames(162, {
        startMs: Date.parse('2026-03-27T02:10:00Z'),
        statusAt: (i) => (i < 123 ? 'final' : i === 123 ? 'in-progress' : 'scheduled'),
        idAt: (i) => (i === 123 ? 'mlb:live-now' : `mlb:g-${String(i).padStart(3, '0')}`),
      });
      games[123] = { ...games[123]!, startTimeUtc: '2026-08-15T23:10:00Z' };
      games[124] = { ...games[124]!, startTimeUtc: '2026-08-16T20:10:00Z' };
      mockMlbSvc.getTeamSeasonSchedule.mockResolvedValue({
        scope: 'MLB regular season and postseason: 2026.',
        games,
      });

      const result = await runToolContract(sportsGetSchedule, {
        league: 'mlb',
        team_name: 'Seattle Mariners',
        limit: 1,
      });

      expect(result.structuredContent).toMatchObject({
        offset: 123,
        effectiveLimit: 1,
        totalReturned: 1,
        nextOffset: 124,
        truncated: true,
        games: [expect.objectContaining({ id: 'mlb:live-now', status: 'in-progress' })],
      });
    });

    it.each([1, 4, 5, 10, 20, 100, 200])(
      'keeps the anchor game on page 1 and fills the page for limit %i',
      async (limit) => {
        vi.useFakeTimers({ toFake: ['Date'] });
        vi.setSystemTime(new Date('2026-12-26T18:00:00Z'));
        mockMlbSvc.getTeams.mockResolvedValue([makeMariners()]);
        const games2026 = makeSeasonGames(162, {
          startMs: Date.parse('2026-03-27T02:10:00Z'),
          statusAt: () => 'final',
        });
        const games2027 = makeSeasonGames(162, {
          startMs: Date.parse('2027-03-25T00:10:00Z'),
          statusAt: () => 'scheduled',
          idAt: (i) => (i === 0 ? 'mlb:anchor' : `mlb:27-${String(i).padStart(3, '0')}`),
        });
        mockMlbSvc.getTeamSeasonSchedule.mockResolvedValue({
          scope: 'MLB regular season and postseason: 2026, 2027.',
          games: [...games2026, ...games2027],
        });

        const result = await runToolContract(sportsGetSchedule, {
          league: 'mlb',
          team_name: 'Seattle Mariners',
          limit,
        });

        const body = structured(result);
        const offset = Number(body.offset);
        const effectiveLimit = Number(body.effectiveLimit);
        expect(effectiveLimit).toBe(limit);
        expect(offset).toBeLessThanOrEqual(162);
        expect(offset + effectiveLimit).toBeGreaterThan(162);
        expect(body.totalReturned).toBe(limit);
        const ids = (body.games ?? []).map((g) => g.id);
        expect(ids).toContain('mlb:anchor');
      },
    );

    it('honors explicit offset: 0 and explicit offset past the end without anchoring', async () => {
      vi.useFakeTimers({ toFake: ['Date'] });
      vi.setSystemTime(new Date('2026-12-26T18:00:00Z'));
      mockMlbSvc.getTeams.mockResolvedValue([makeMariners()]);
      const games = makeSeasonGames(162, {
        startMs: Date.parse('2026-03-27T02:10:00Z'),
        statusAt: () => 'final',
        idAt: (i) => (i === 0 ? 'mlb:first' : `mlb:26-${String(i).padStart(3, '0')}`),
      });
      mockMlbSvc.getTeamSeasonSchedule.mockResolvedValue({
        scope: 'MLB regular season and postseason: 2026.',
        games,
      });

      const fromZero = await runToolContract(sportsGetSchedule, {
        league: 'mlb',
        team_name: 'Seattle Mariners',
        offset: 0,
      });
      const fromZeroBody = structured(fromZero);
      expect(fromZero.structuredContent).toMatchObject({
        offset: 0,
        totalReturned: 100,
        nextOffset: 100,
        truncated: true,
      });
      expect(fromZeroBody.games?.[0]?.id).toBe('mlb:first');
      const notice = fromZeroBody.notice ?? '';
      expect(notice).toContain('nextOffset');
      expect(notice).not.toContain('offset: 0');
      expect(notice).not.toContain('date_from');

      const pastEnd = await runToolContract(sportsGetSchedule, {
        league: 'mlb',
        team_name: 'Seattle Mariners',
        offset: 500,
      });
      const pastEndBody = structured(pastEnd);
      expect(pastEnd.structuredContent).toMatchObject({
        offset: 500,
        games: [],
        totalReturned: 0,
        availableGames: 162,
        truncated: false,
      });
      expect(pastEndBody.nextOffset).toBeUndefined();
      expect(pastEndBody.notice).toBeUndefined();
    });

    it('anchors deep-playoff ESPN undated team schedules exceeding 100 games and uses undated notices', async () => {
      vi.useFakeTimers({ toFake: ['Date'] });
      vi.setSystemTime(new Date('2026-06-15T18:00:00Z'));
      mockEspnSvc.getTeams.mockResolvedValue([
        makeTeam({
          id: 'espn:25',
          espnId: '25',
          name: 'Thunder',
          displayName: 'Oklahoma City Thunder',
          abbreviation: 'OKC',
          league: 'nba',
        }),
      ]);
      const games = makeSeasonGames(103, {
        source: 'espn',
        startMs: Date.parse('2025-10-05T18:00:00Z'),
        stepMs: 2 * 86_400_000,
        statusAt: (i) => (i < 101 ? 'final' : 'scheduled'),
        idAt: (i) => (i === 101 ? 'espn:finals-game' : `espn:okc-${String(i).padStart(3, '0')}`),
      });
      games[101] = { ...games[101]!, startTimeUtc: '2026-06-16T00:30:00Z', status: 'scheduled' };
      games[102] = { ...games[102]!, startTimeUtc: '2026-06-19T00:30:00Z', status: 'scheduled' };
      mockEspnSvc.getTeamSchedule.mockResolvedValue(games);

      const full = await runToolContract(sportsGetSchedule, {
        league: 'nba',
        team_name: 'Oklahoma City Thunder',
      });
      const fullBody = structured(full);
      expect(full.structuredContent).toMatchObject({
        availableGames: 103,
        effectiveLimit: 100,
        offset: 3,
        totalReturned: 100,
        truncated: false,
      });
      expect((fullBody.games ?? []).map((g) => g.id)).toContain('espn:finals-game');
      expect(fullBody.notice ?? '').toContain('offset 3');
      expect(fullBody.notice ?? '').toContain('offset: 0');

      const paged = await runToolContract(sportsGetSchedule, {
        league: 'nba',
        team_name: 'Oklahoma City Thunder',
        limit: 10,
      });
      expect(paged.structuredContent).toMatchObject({
        availableGames: 103,
        effectiveLimit: 10,
        offset: 93,
        totalReturned: 10,
        truncated: false,
      });
      const pagedFromStart = await runToolContract(sportsGetSchedule, {
        league: 'nba',
        team_name: 'Oklahoma City Thunder',
        limit: 10,
        offset: 0,
      });
      const notice = structured(pagedFromStart).notice ?? '';
      expect(notice).toContain('nextOffset');
      expect(notice).toContain('team_name');
      expect(notice).not.toContain('date_from');
      expect(notice).not.toContain('date_to');
    });

    it('combines limit clamping, anchor disclosure, and undated continuation in one notice', async () => {
      vi.useFakeTimers({ toFake: ['Date'] });
      vi.setSystemTime(new Date('2026-08-15T18:00:00Z'));
      mockMlbSvc.getTeams.mockResolvedValue([makeMariners()]);
      const games = makeSeasonGames(400, {
        startMs: Date.parse('2026-02-15T18:00:00Z'),
        statusAt: (i) => (i < 180 ? 'final' : 'scheduled'),
      });
      games[180] = { ...games[180]!, startTimeUtc: '2026-08-15T23:10:00Z', status: 'scheduled' };
      mockMlbSvc.getTeamSeasonSchedule.mockResolvedValue({
        scope: 'MLB regular season and postseason: 2026, 2027.',
        games,
      });

      const result = await runToolContract(sportsGetSchedule, {
        league: 'mlb',
        team_name: 'Seattle Mariners',
        limit: 300,
      });

      expect(result.structuredContent).toMatchObject({
        availableGames: 400,
        effectiveLimit: 200,
        offset: 166,
        totalReturned: 200,
        nextOffset: 366,
        truncated: true,
      });
      const notice = structured(result).notice ?? '';
      expect(notice).toContain('Requested limit 300 clamped to 200.');
      expect(notice).toContain('offset 166');
      expect(notice).toContain('offset: 0');
      expect(notice).toContain('nextOffset');
      expect(notice).toContain('team_name');
      expect(notice).not.toContain('date_from');
      expect(JSON.stringify(result.content)).toContain(notice);
    });
  });
});
