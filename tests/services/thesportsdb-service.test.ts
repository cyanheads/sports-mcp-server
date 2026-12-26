/**
 * @fileoverview TheSportsDB normalization and empty-result characterization.
 * @module tests/services/thesportsdb-service.test
 */

import { createMockContext } from '@cyanheads/mcp-ts-core/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TheSportsDbService } from '@/services/thesportsdb/thesportsdb-service.js';

describe('TheSportsDbService', () => {
  it.each([
    [{ strBadge: 'current', strTeamBadge: 'legacy' }, 'current'],
    [{ strBadge: '', strTeamBadge: 'legacy' }, 'legacy'],
    [{ strTeamBadge: 'legacy' }, 'legacy'],
    [{ strBadge: '', strTeamBadge: '' }, null],
  ])('preserves current and legacy badges %j', async (fields, logoUrl) => {
    vi.mocked(fetch).mockResolvedValueOnce(Response.json({ teams: [{ idTeam: '1', ...fields }] }));
    await expect(
      new TheSportsDbService().lookupTeam('1', createMockContext()),
    ).resolves.toMatchObject({ logoUrl });
  });
  it.each([
    ['39832', '39832'],
    ['', null],
    ['0', null],
    [undefined, null],
  ])('maps supplied player ESPN ID %j', async (idESPN, expected) => {
    vi.mocked(fetch).mockResolvedValueOnce(
      Response.json({ players: [{ idPlayer: '34185573', strPlayer: 'Shohei Ohtani', idESPN }] }),
    );
    await expect(
      new TheSportsDbService().lookupPlayer('34185573', createMockContext()),
    ).resolves.toMatchObject({ espnId: expected });
  });
  beforeEach(() =>
    vi.stubGlobal(
      'fetch',
      vi.fn(() => {
        throw new Error('Unexpected fetch');
      }),
    ),
  );
  afterEach(() => vi.unstubAllGlobals());

  it.each([{ teams: null }, { teams: [] }])('preserves empty teams %j', async (body) => {
    vi.mocked(fetch).mockResolvedValueOnce(Response.json(body));
    await expect(
      new TheSportsDbService().searchTeams('Sea & Sound', createMockContext()),
    ).resolves.toEqual([]);
    expect(fetch).toHaveBeenCalledWith(
      expect.stringContaining('t=Sea%20%26%20Sound'),
      expect.anything(),
    );
  });

  it.each([{}, { teams: 'error' }, { teams: [{}] }])(
    'rejects invalid team data %j',
    async (body) => {
      vi.mocked(fetch).mockImplementation(async () => Response.json(body));
      const service = new TheSportsDbService();
      await expect(service.searchTeams('Seattle', createMockContext())).rejects.toThrow(
        'invalid team',
      );
      await expect(service.lookupTeam('1', createMockContext())).rejects.toThrow('invalid team');
    },
  );

  it.each([{ players: null }, {}, { players: [] }, { players: 'Invalid Player ID passed' }])(
    'preserves missing player %j',
    async (body) => {
      vi.mocked(fetch).mockResolvedValueOnce(Response.json(body));
      await expect(
        new TheSportsDbService().lookupPlayer('123', createMockContext()),
      ).resolves.toBeNull();
    },
  );

  it('normalizes sparse players without losing biography text', async () => {
    const description = 'First paragraph.\r\nSecond paragraph.';
    vi.mocked(fetch).mockResolvedValueOnce(
      Response.json({
        players: [{ idPlayer: '12', strPlayer: 'Player', strDescriptionEN: description }],
      }),
    );
    await expect(new TheSportsDbService().lookupPlayer('12', createMockContext())).resolves.toEqual(
      {
        id: 'tsdb:12',
        tsdbId: '12',
        espnId: null,
        name: 'Player',
        team: null,
        position: null,
        nationality: null,
        birthDate: null,
        height: null,
        weight: null,
        description,
        thumbnailUrl: null,
        source: 'thesportsdb',
      },
    );
  });

  it('normalizes team IDs and sparse metadata', async () => {
    vi.mocked(fetch).mockResolvedValueOnce(
      Response.json({
        teams: [{ idTeam: '42', idESPN: '0', strTeam: 'Team', strCountry: 'Country' }],
      }),
    );
    await expect(new TheSportsDbService().lookupTeam('42', createMockContext())).resolves.toEqual({
      id: 'tsdb:42',
      tsdbId: '42',
      espnId: null,
      mlbId: null,
      name: 'Team',
      displayName: 'Team',
      abbreviation: '',
      location: 'Country',
      league: '',
      logoUrl: null,
      venueId: null,
      venueName: null,
      source: 'thesportsdb',
    });
  });

  it.each([
    ['LA Clippers', ['LA Clippers']],
    [
      'Club Atlético de Madrid, Atlético de Madrid, At. Madrid ,Atl. Madrid, , ',
      ['Club Atlético de Madrid', 'Atlético de Madrid', 'At. Madrid', 'Atl. Madrid'],
    ],
    ['', undefined],
    [' ,  , ', undefined],
    [null, undefined],
  ])('parses strTeamAlternate %j into alternateNames', async (strTeamAlternate, expected) => {
    vi.mocked(fetch).mockResolvedValueOnce(
      Response.json({
        teams: [
          { idTeam: '134866', idESPN: '0', strTeam: 'Los Angeles Clippers', strTeamAlternate },
        ],
      }),
    );
    const team = await new TheSportsDbService().lookupTeam('134866', createMockContext());
    expect(team?.alternateNames).toEqual(expected);
  });
});
