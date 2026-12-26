/**
 * @fileoverview Tests for sports_find_player tool.
 * @module tests/tools/sports-find-player.tool.test
 */

import { createMockContext, runToolContract } from '@cyanheads/mcp-ts-core/testing';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { NormalizedPlayer } from '@/services/types.js';

const config = vi.hoisted(() => ({ theSportsDbApiKey: '123' }));
vi.mock('@/config/server-config.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/config/server-config.js')>()),
  getServerConfig: () => config,
}));

vi.mock('@/services/thesportsdb/thesportsdb-service.js', () => ({
  getTheSportsDbService: vi.fn(),
}));

import { sportsFindPlayer } from '@/mcp-server/tools/definitions/sports-find-player.tool.js';
import { getTheSportsDbService } from '@/services/thesportsdb/thesportsdb-service.js';
import { firstText } from '../helpers/tool-result.js';

function makePlayer(overrides: Partial<NormalizedPlayer> = {}): NormalizedPlayer {
  return {
    id: 'tsdb:34185573',
    tsdbId: '34185573',
    espnId: null,
    name: 'Shohei Ohtani',
    team: 'Los Angeles Dodgers',
    position: 'Designated Hitter',
    nationality: 'Japanese',
    birthDate: '1994-07-05',
    height: '6\'4"',
    weight: '210 lbs',
    description: 'Two-way star pitcher and hitter.',
    thumbnailUrl: 'https://example.com/ohtani.jpg',
    source: 'thesportsdb',
    ...overrides,
  };
}

describe('sportsFindPlayer', () => {
  const mockTsdbSvc = { searchPlayers: vi.fn() };

  beforeEach(() => {
    config.theSportsDbApiKey = '123';
    vi.clearAllMocks();
    vi.mocked(getTheSportsDbService).mockReturnValue(
      mockTsdbSvc as unknown as ReturnType<typeof getTheSportsDbService>,
    );
  });
  it.each(['123', 'custom-key', '3'])(
    'only identifies the known free key %s on both surfaces',
    async (key) => {
      config.theSportsDbApiKey = key;
      mockTsdbSvc.searchPlayers.mockResolvedValue([makePlayer()]);
      const result = await runToolContract(sportsFindPlayer, {
        query: 'Shohei Ohtani',
        sport: 'Curling',
      });
      expect(result.structuredContent).toMatchObject({ totalFound: 1 });
      if (key === '123') {
        expect(result.structuredContent).toMatchObject({
          notice: expect.stringContaining('may be incomplete'),
        });
        expect(JSON.stringify(result.content)).toContain('may be incomplete');
      } else {
        expect(result.structuredContent).not.toHaveProperty('notice');
        expect(JSON.stringify(result.content)).not.toContain('may be incomplete');
      }
    },
  );

  it.each(['', '   '])('rejects blank query %j', (query) => {
    expect(sportsFindPlayer.input.safeParse({ query }).success).toBe(false);
  });

  it('returns matching players from TheSportsDB', async () => {
    const player = makePlayer();
    mockTsdbSvc.searchPlayers.mockResolvedValue([player]);

    const ctx = createMockContext({ errors: sportsFindPlayer.errors });
    const input = sportsFindPlayer.input.parse({ query: 'Shohei Ohtani' });
    const result = await sportsFindPlayer.handler(input, ctx);

    expect(result.players).toHaveLength(1);
    const [first] = result.players;
    expect(first).toBeDefined();
    if (!first) throw new Error('Expected player');
    expect(first.name).toBe('Shohei Ohtani');
    expect(first.id).toBe('tsdb:34185573');
    expect(result.totalFound).toBe(1);
  });

  it('throws no_match when TheSportsDB returns empty results, with recovery hint', async () => {
    mockTsdbSvc.searchPlayers.mockResolvedValue([]);

    const ctx = createMockContext({ errors: sportsFindPlayer.errors });
    const input = sportsFindPlayer.input.parse({ query: 'ZZZNONEXISTENT' });

    await expect(sportsFindPlayer.handler(input, ctx)).rejects.toMatchObject({
      data: { reason: 'no_match', recovery: { hint: expect.any(String) } },
    });
  });

  it('sport parameter is advisory — all players returned regardless of sport value', async () => {
    const player = makePlayer();
    mockTsdbSvc.searchPlayers.mockResolvedValue([player]);

    const ctx = createMockContext({ errors: sportsFindPlayer.errors });
    const input = sportsFindPlayer.input.parse({ query: 'Messi', sport: 'Curling' });
    const result = await sportsFindPlayer.handler(input, ctx);

    // Sport filter is advisory — Messi is returned even though sport: "Curling"
    expect(result.players).toHaveLength(1);
    const [first] = result.players;
    expect(first).toBeDefined();
    if (!first) throw new Error('Expected player');
    expect(first.name).toBe('Shohei Ohtani');
  });

  it('handles sparse payload — player with no team or nationality', async () => {
    const sparsePlayer = makePlayer({
      team: null,
      nationality: null,
      position: null,
      birthDate: null,
      thumbnailUrl: null,
    });
    mockTsdbSvc.searchPlayers.mockResolvedValue([sparsePlayer]);

    const ctx = createMockContext({ errors: sportsFindPlayer.errors });
    const input = sportsFindPlayer.input.parse({ query: 'Ohtani' });
    const result = await sportsFindPlayer.handler(input, ctx);

    const [first] = result.players;
    expect(first).toBeDefined();
    if (!first) throw new Error('Expected player');
    expect(first.team).toBeNull();
    expect(first.nationality).toBeNull();
  });

  it('formats output completely', () => {
    const result = {
      players: [
        {
          id: 'tsdb:34185573',
          tsdbId: '34185573',
          name: 'Shohei Ohtani',
          team: 'Los Angeles Dodgers',
          position: 'DH',
          nationality: 'Japanese',
          birthDate: '1994-07-05',
          thumbnailUrl: 'https://example.com/ohtani.jpg',
          source: 'thesportsdb' as const,
        },
      ],
      query: 'Shohei Ohtani',
      totalFound: 1,
    };
    const blocks = sportsFindPlayer.format!(result);
    const text = firstText(blocks);
    expect(text).toContain('Shohei Ohtani');
    expect(text).toContain('tsdb:34185573');
    expect(text).toContain('34185573');
    expect(text).toContain('thesportsdb');
    expect(text).toContain('Japanese');
  });
});
