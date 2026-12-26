/**
 * @fileoverview Unit and linearity tests for team name folding and deterministic team selection.
 * @module tests/services/team-resolver.test
 */
import { describe, expect, it } from 'vitest';
import { ambiguityDetails, foldTeamText, teamCandidates } from '@/services/team-resolver.js';
import type { NormalizedTeam } from '@/services/types.js';

function makeTeam(overrides: Partial<NormalizedTeam> = {}): NormalizedTeam {
  return {
    id: 'espn:1',
    espnId: '1',
    mlbId: null,
    tsdbId: null,
    name: 'Atlético Madrid',
    abbreviation: 'ATM',
    location: 'Atlético Madrid',
    displayName: 'Atlético Madrid',
    league: 'esp.1',
    logoUrl: null,
    venueId: null,
    venueName: null,
    source: 'espn',
    ...overrides,
  };
}

describe('teamCandidates characterization', () => {
  const teams: NormalizedTeam[] = [
    makeTeam({
      id: 'espn:1068',
      espnId: '1068',
      name: 'Atlético Madrid',
      displayName: 'Atlético Madrid',
      location: 'Atlético Madrid',
      abbreviation: 'ATM',
    }),
    makeTeam({
      id: 'espn:96',
      espnId: '96',
      name: 'Alavés',
      displayName: 'Alavés',
      location: 'Alavés',
      abbreviation: 'ALA',
    }),
    makeTeam({
      id: 'espn:99',
      espnId: '99',
      name: 'Málaga',
      displayName: 'Málaga',
      location: 'Málaga',
      abbreviation: 'MCF',
    }),
    makeTeam({
      id: 'espn:9720',
      espnId: '9720',
      name: 'CF Montréal',
      displayName: 'CF Montréal',
      location: 'CF Montréal',
      abbreviation: 'MTL',
    }),
    makeTeam({
      id: 'espn:268',
      espnId: '268',
      name: 'Borussia Mönchengladbach',
      displayName: 'Borussia Mönchengladbach',
      location: 'Borussia Mönchengladbach',
      abbreviation: 'BMG',
    }),
    makeTeam({
      id: 'espn:23',
      espnId: '23',
      name: 'Spartans',
      displayName: 'San José State Spartans',
      location: 'San José State',
      abbreviation: 'SJSU',
    }),
    makeTeam({
      id: 'espn:2980',
      espnId: '2980',
      name: 'Bodo/Glimt',
      displayName: 'Bodo/Glimt',
      location: 'Bodo/Glimt',
      abbreviation: 'BODO',
    }),
    makeTeam({
      id: 'espn:436',
      espnId: '436',
      name: 'Fenerbahce',
      displayName: 'Fenerbahce',
      location: 'Fenerbahce',
      abbreviation: 'FEN',
    }),
    makeTeam({
      id: 'espn:10',
      espnId: '10',
      name: 'Canadiens',
      displayName: 'Montreal Canadiens',
      location: 'Montreal',
      abbreviation: 'MTL',
    }),
    makeTeam({
      id: 'espn:598',
      espnId: '598',
      name: '1. FC Union Berlin',
      displayName: '1. FC Union Berlin',
      location: '1. FC Union Berlin',
      abbreviation: 'FCU',
    }),
    makeTeam({
      id: 'espn:193',
      espnId: '193',
      name: 'D.C. United',
      displayName: 'D.C. United',
      location: 'D.C. United',
      abbreviation: 'DC',
    }),
    makeTeam({
      id: 'espn:62',
      espnId: '62',
      name: 'Rainbow Warriors',
      displayName: "Hawai'i Rainbow Warriors",
      location: "Hawai'i",
      abbreviation: 'HAW',
    }),
    makeTeam({
      id: 'espn:500',
      espnId: '500',
      name: 'United',
      displayName: 'DC',
      location: 'Washington',
      abbreviation: 'DCX',
    }),
    makeTeam({
      id: 'espn:501',
      espnId: '501',
      name: 'United',
      displayName: 'Manchester United',
      location: 'Manchester',
      abbreviation: 'MAN',
    }),
  ];

  it('prefers exact displayName or abbreviation over partial matches and preserves punctuation', () => {
    expect(teamCandidates(teams, '  dc  ').map((t) => t.id)).toEqual(['espn:193', 'espn:500']);
    expect(teamCandidates(teams, '1. FC Union Berlin').map((t) => t.id)).toEqual(['espn:598']);
    expect(teamCandidates(teams, "Hawai'i").map((t) => t.id)).toEqual(['espn:62']);
    expect(teamCandidates(teams, 'Hawaii')).toEqual([]);
    expect(teamCandidates(teams, 'DC United')).toEqual([]);
    expect(teamCandidates(teams, 'United').map((t) => t.id)).toEqual([
      'espn:193',
      'espn:500',
      'espn:501',
    ]);
  });

  it('distinguishes separable and identical ambiguity candidates', () => {
    const separable = ambiguityDetails([
      makeTeam({ id: 'espn:1', displayName: 'New York Jets', abbreviation: 'NYJ' }),
      makeTeam({ id: 'espn:2', displayName: 'New York Giants', abbreviation: 'NYG' }),
    ]);
    expect(separable.recovery.hint).toContain('Choose an exact full name or abbreviation');

    const identical = ambiguityDetails([
      makeTeam({ id: 'espn:599', displayName: 'Roosevelt Lakers', abbreviation: 'RSVT' }),
      makeTeam({ id: 'espn:127991', displayName: 'Roosevelt Lakers', abbreviation: 'RSVT' }),
    ]);
    expect(identical.recovery.hint).toContain('cannot distinguish');
  });

  it.each([
    ['Atletico Madrid', 'espn:1068'],
    ['Alaves', 'espn:96'],
    ['Malaga', 'espn:99'],
    ['CF Montreal', 'espn:9720'],
    ['Borussia Monchengladbach', 'espn:268'],
    ['San Jose State', 'espn:23'],
    ['Bodø/Glimt', 'espn:2980'],
    ['Fenerbahçe', 'espn:436'],
    ['Montréal Canadiens', 'espn:10'],
  ])('matches folded selector %s to %s in both directions', (selector, expectedId) => {
    expect(teamCandidates(teams, selector).map((t) => t.id)).toEqual([expectedId]);
  });

  it('marks candidates differing only by diacritics as indistinguishable in ambiguityDetails', () => {
    const details = ambiguityDetails([
      makeTeam({ id: 'espn:1', displayName: 'Alavés', abbreviation: 'ALA' }),
      makeTeam({ id: 'espn:2', displayName: 'Alaves', abbreviation: 'ALA' }),
    ]);
    expect(details.recovery.hint).toContain('cannot distinguish');
    expect(details.candidates).toEqual([
      { name: 'Alavés', abbreviation: 'ALA', id: 'espn:1' },
      { name: 'Alaves', abbreviation: 'ALA', id: 'espn:2' },
    ]);
  });
});

describe('foldTeamText', () => {
  it.each([
    ['Atlético Madrid', 'atletico madrid'],
    ['Alavés', 'alaves'],
    ['Málaga', 'malaga'],
    ['CF Montréal', 'cf montreal'],
    ['Borussia Mönchengladbach', 'borussia monchengladbach'],
    ['San José State Spartans', 'san jose state spartans'],
    ['Bodø/Glimt', 'bodo/glimt'],
    ['Fenerbahçe', 'fenerbahce'],
    ['Łódź', 'lodz'],
    ['Đakovo', 'dakovo'],
    ['Ðorđe', 'dorde'],
    ['1. Fußball-Club Köln', '1. fussball-club koln'],
    ['Ærø', 'aero'],
    ['Œuvre', 'oeuvre'],
    ['İSTANBUL', 'istanbul'],
    ['Diyarbakır', 'diyarbakir'],
    ['e\u0301', 'e'],
    ['St. Louis', 'st. louis'],
    ['D.C. United', 'd.c. united'],
    ['1. FC Union Berlin', '1. fc union berlin'],
    ["Hawai'i", "hawai'i"],
  ])('folds %j to %j without stripping punctuation', (input, expected) => {
    expect(foldTeamText(input)).toBe(expected);
  });

  function measureThreadCpuUs(fn: () => void): number {
    const start = process.threadCpuUsage();
    fn();
    const elapsed = process.threadCpuUsage(start);
    return elapsed.user + elapsed.system;
  }

  it.each([
    ['combining marks', (n: number) => `a${'\u0323\u0301'.repeat(n)}`],
    ['long line with trailing newline', (n: number) => `${'§1 x'.repeat(n)}\ny`],
    ['repeated line breaks', (n: number) => '  \r\n'.repeat(n)],
  ])(
    'keeps thread CPU time linear across 64x growth for %s',
    (_label, buildInput) => {
      const baseSize = 5_000;
      const baseInput = buildInput(baseSize);
      const baseReps = 8;
      // Warm up JIT before measuring
      for (let i = 0; i < 4; i++) foldTeamText(baseInput);

      for (let size = baseSize * 2; size <= baseSize * 64; size *= 2) {
        const largeInput = buildInput(size);
        let leastRatio = Number.POSITIVE_INFINITY;
        let leastLargeUs = Number.POSITIVE_INFINITY;

        for (let sample = 0; sample < 5; sample++) {
          const baseBatchUs = measureThreadCpuUs(() => {
            for (let i = 0; i < baseReps; i++) foldTeamText(baseInput);
          });
          const largeUs = measureThreadCpuUs(() => {
            foldTeamText(largeInput);
          });
          const basePerCallUs = Math.max(baseBatchUs / baseReps, 1);
          const ratio = largeUs / basePerCallUs;
          if (ratio < leastRatio) leastRatio = ratio;
          if (largeUs < leastLargeUs) leastLargeUs = largeUs;
        }

        const scale = size / baseSize;
        const perSizeBoundUs = Math.max(150_000, scale * 15_000);
        expect(leastRatio).toBeLessThan(256);
        expect(leastLargeUs).toBeLessThan(perSizeBoundUs);
      }
    },
    0,
  );
});
