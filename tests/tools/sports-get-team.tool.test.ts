/**
 * @fileoverview Tests for sports_get_team tool.
 * @module tests/tools/sports-get-team.tool.test
 */

import { createMockContext, runToolContract } from '@cyanheads/mcp-ts-core/testing';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { NormalizedGame, NormalizedTeam } from '@/services/types.js';

vi.mock('@/services/espn/espn-service.js', () => ({
  getEspnService: vi.fn(),
}));
vi.mock('@/services/mlb/mlb-service.js', () => ({
  getMlbService: vi.fn(),
}));

import { sportsGetTeam } from '@/mcp-server/tools/definitions/sports-get-team.tool.js';
import { getEspnService } from '@/services/espn/espn-service.js';
import { getMlbService } from '@/services/mlb/mlb-service.js';
import { firstText } from '../helpers/tool-result.js';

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
    venueName: 'Lumen Field',
    source: 'espn',
    ...overrides,
  };
}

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
    startTimeUtc: `${new Date(Date.now() + 7 * 86400_000).toISOString().slice(0, 16)}:00Z`,
    venue: 'AT&T Stadium',
    source: 'espn',
    ...overrides,
  };
}

describe('sportsGetTeam', () => {
  const mockEspnSvc = {
    getTeams: vi.fn(),
    getTeamDetail: vi.fn(),
    getTeamRoster: vi.fn(),
    getTeamSchedule: vi.fn(),
  };
  const mockMlbSvc = {
    getTeams: vi.fn(),
    getTeamRoster: vi.fn(),
    getSchedule: vi.fn(),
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

  it.each(['', '   '])('rejects blank team_name %j', (team_name) => {
    expect(sportsGetTeam.input.safeParse({ league: 'nfl', team_name }).success).toBe(false);
  });

  it('returns team detail with roster and fixtures (ESPN path)', async () => {
    const team = makeTeam();
    const upcomingGame = makeGame();
    mockEspnSvc.getTeams.mockResolvedValue([team]);
    mockEspnSvc.getTeamDetail.mockResolvedValue(team);
    mockEspnSvc.getTeamRoster.mockResolvedValue([
      { position: 'QB', name: 'Geno Smith', jersey: '7' },
    ]);
    mockEspnSvc.getTeamSchedule.mockResolvedValue([upcomingGame]);

    const ctx = createMockContext({ errors: sportsGetTeam.errors });
    const input = sportsGetTeam.input.parse({ league: 'nfl', team_name: 'Seahawks' });
    const result = await sportsGetTeam.handler(input, ctx);

    expect(result.team.name).toBe('Seahawks');
    expect(result.roster).toHaveLength(1);
    const [first] = result.roster;
    expect(first).toBeDefined();
    if (!first) throw new Error('Expected roster entry');
    expect(first.name).toBe('Geno Smith');
    expect(result.upcomingFixtures).toHaveLength(1);
  });
  it('delivers active roster positions, missing jerseys, and venue on both surfaces', async () => {
    mockEspnSvc.getTeams.mockResolvedValue([makeTeam()]);
    const detail = {
      record: { overall: '9-5', home: '6-2', road: '3-3' },
      standingSummary: '2nd in NFC West',
    };
    mockEspnSvc.getTeamDetail.mockResolvedValue({ ...makeTeam(), ...detail });
    mockEspnSvc.getTeamRoster.mockResolvedValue([
      { name: 'Active Player', position: 'QB', jersey: null },
    ]);
    mockEspnSvc.getTeamSchedule.mockResolvedValue([]);
    const result = await runToolContract(sportsGetTeam, { league: 'nfl', team_name: 'Seahawks' });
    expect(result.structuredContent).toMatchObject({
      team: { venueName: 'Lumen Field', ...detail },
      roster: [{ name: 'Active Player', position: 'QB', jersey: null }],
    });
    for (const value of ['Active Player', 'QB', 'Lumen Field'])
      expect(JSON.stringify(result.content)).toContain(value);
    for (const value of ['9-5', '6-2', '3-3', '2nd in NFC West'])
      expect(JSON.stringify(result.content)).toContain(value);
  });

  it('throws team_not_found when ESPN team search yields nothing', async () => {
    mockEspnSvc.getTeams.mockResolvedValue([
      makeTeam({ name: 'Cowboys', displayName: 'Dallas Cowboys', abbreviation: 'DAL' }),
    ]);

    const ctx = createMockContext({ errors: sportsGetTeam.errors });
    const input = sportsGetTeam.input.parse({ league: 'nfl', team_name: 'NOMATCH_XYZ' });

    await expect(sportsGetTeam.handler(input, ctx)).rejects.toMatchObject({
      data: { reason: 'team_not_found' },
    });
  });

  it('retains inventory venue and roster when the ESPN detail is absent', async () => {
    mockEspnSvc.getTeams.mockResolvedValue([makeTeam()]);
    mockEspnSvc.getTeamDetail.mockResolvedValue(null);
    mockEspnSvc.getTeamRoster.mockResolvedValue([
      { name: 'Active Player', position: 'QB', jersey: null },
    ]);
    mockEspnSvc.getTeamSchedule.mockResolvedValue([]);
    const result = await runToolContract(sportsGetTeam, { league: 'nfl', team_name: 'SEA' });
    expect(result.structuredContent).toMatchObject({
      team: { venueName: 'Lumen Field' },
      roster: [{ name: 'Active Player' }],
    });
    expect(JSON.stringify(result.content)).toContain('Lumen Field');
    expect(result.structuredContent).toMatchObject({
      team: { record: null, standingSummary: null },
    });
    expect(JSON.stringify(result.content)).toContain('Record:** N/A');
  });

  it('formats output completely', () => {
    const result = {
      team: {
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
        venueName: 'Lumen Field',
        record: null,
        standingSummary: null,
        source: 'espn' as const,
      },
      roster: [{ name: 'Geno Smith', position: 'QB', jersey: '7' }],
      recentResults: [],
      upcomingFixtures: [makeGame()],
    };
    const blocks = sportsGetTeam.format!(result);
    const text = firstText(blocks);
    expect(text).toContain('Seattle Seahawks');
    expect(text).toContain('espn:26');
    expect(text).toContain('Geno Smith');
    expect(text).toContain('QB');
    expect(text).toContain('espn:500');
  });

  it('carries team_not_found recovery on both client surfaces', async () => {
    mockEspnSvc.getTeams.mockResolvedValue([]);
    const result = await runToolContract(sportsGetTeam, { league: 'nfl', team_name: 'Missing' });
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

  it('keeps the last five results and first three fixtures across both surfaces', async () => {
    mockEspnSvc.getTeams.mockResolvedValue([makeTeam()]);
    mockEspnSvc.getTeamDetail.mockResolvedValue(makeTeam());
    mockEspnSvc.getTeamRoster.mockResolvedValue([]);
    mockEspnSvc.getTeamSchedule.mockResolvedValue([
      ...Array.from({ length: 8 }, (_, i) =>
        makeGame({
          id: `espn:past-${i}`,
          status: 'final',
          startTimeUtc: `2020-01-0${i + 1}T12:00:00Z`,
        }),
      ),
      ...Array.from({ length: 6 }, (_, i) =>
        makeGame({ id: `espn:future-${i}`, startTimeUtc: '2099-01-01T12:00:00Z' }),
      ),
    ]);
    const result = await sportsGetTeam.handler(
      { league: 'nfl', team_name: 'Seahawks' },
      createMockContext({ errors: sportsGetTeam.errors }),
    );
    expect(result.recentResults.map((game) => game.id)).toEqual([
      'espn:past-7',
      'espn:past-6',
      'espn:past-5',
      'espn:past-4',
      'espn:past-3',
    ]);
    expect(result.upcomingFixtures.map((game) => game.id)).toEqual([
      'espn:future-0',
      'espn:future-1',
      'espn:future-2',
    ]);
    const text = firstText(sportsGetTeam.format!(result));
    for (const game of [...result.recentResults, ...result.upcomingFixtures])
      expect(text).toContain(game.id);
    expect(text).not.toContain('espn:past-2');
    expect(text).not.toContain('espn:future-3');
  });

  it.each([
    ['Seattle Kraken', '124292', '15-14-7'],
    ['New Jersey Devils', '11', '27-11-0'],
  ])(
    'renders NHL W-L-OTL record identically on structuredContent and content[] for %s',
    async (displayName, espnId, overall) => {
      const team = makeTeam({
        id: `espn:${espnId}`,
        espnId,
        name: displayName.split(' ').at(-1) ?? displayName,
        displayName,
        abbreviation: espnId === '11' ? 'NJD' : 'SEA',
        league: 'nhl',
      });
      mockEspnSvc.getTeams.mockResolvedValue([team]);
      mockEspnSvc.getTeamDetail.mockResolvedValue({
        ...team,
        record: { overall, home: null, road: null },
        standingSummary: '12th in Western Conference',
      });
      mockEspnSvc.getTeamRoster.mockResolvedValue([]);
      mockEspnSvc.getTeamSchedule.mockResolvedValue([]);

      const result = await runToolContract(sportsGetTeam, {
        league: 'nhl',
        team_name: displayName,
      });

      expect(mockEspnSvc.getTeamDetail).toHaveBeenCalledWith(
        'hockey',
        'nhl',
        espnId,
        expect.anything(),
      );
      expect(result.structuredContent).toMatchObject({
        team: { record: { overall, home: null, road: null } },
      });
      expect(JSON.stringify(result.content)).toContain(
        `**Record:** Overall ${overall} | Home N/A | Road N/A`,
      );
    },
  );
});
