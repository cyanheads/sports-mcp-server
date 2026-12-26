/**
 * @fileoverview Shared normalized domain types for sports data aggregation.
 * @module services/types
 */

/** Routing configuration for a league: which ESPN path and MLB league IDs to use. */
export interface LeagueRoute {
  espnLeague: string;
  espnSport: string;
  mlbLeagueId: number[] | null;
  theSportsDbLeagueAliases?: readonly string[];
}

/** A normalized game record from any source. */
export interface NormalizedGame {
  awayTeam: { id: string; name: string; abbreviation: string; score: string | null };
  clock: string | null;
  homeTeam: { id: string; name: string; abbreviation: string; score: string | null };
  id: string;
  period: number | null;
  /** Provider-assigned calendar day used for schedule ordering, independent of UTC start. */
  providerDate?: string;
  shortName: string;
  source: 'espn' | 'mlbstats';
  startTimeUtc: string;
  status: 'scheduled' | 'in-progress' | 'final' | 'postponed' | 'cancelled';
  statusDetail: string | null;
  venue: string | null;
}

/** Game-only detail; unsupported or unavailable sections remain empty. */
export interface GameDetail {
  game: NormalizedGame;
  leaders: Array<{
    team: GameTeam;
    category: string;
    label: string | null;
    player: GamePerson;
    displayValue: string | null;
  }>;
  periodScores: Array<{
    period: number;
    label: string | null;
    homeScore: string | null;
    awayScore: string | null;
  }>;
  scoringPlays: Array<{
    id: string | null;
    period: number | null;
    clock: string | null;
    teamId: string | null;
    text: string;
    homeScore: string | null;
    awayScore: string | null;
    participants: GamePerson[];
  }>;
  teamStats: Array<{
    team: GameTeam;
    statistics: Array<{ name: string; label: string | null; value: string | null }>;
  }>;
}

/** Provider identity in game detail without a score. */
export interface GameTeam {
  abbreviation: string;
  id: string;
  name: string;
}

/** Provider athlete identity; names may be absent on scoring events. */
export interface GamePerson {
  id: string;
  name: string | null;
}

/** A normalized team record from any source. */
export interface NormalizedTeam {
  abbreviation: string;
  /** Optional provider-supplied alternate names used internally for cross-provider linking. */
  alternateNames?: readonly string[];
  displayName: string;
  espnId: string | null;
  id: string;
  league: string;
  location: string;
  logoUrl: string | null;
  mlbId: number | null;
  name: string;
  source: 'espn' | 'mlbstats' | 'thesportsdb';
  tsdbId: string | null;
  venueId: string | null;
  venueName: string | null;
}

/** A normalized standings entry for a team in a league. */
export interface NormalizedStanding {
  clincher: string | null;
  divisionRank: string | null;
  gamesBehind: string | null;
  gamesPlayed: number | null;
  group: string | null;
  losses: number;
  overtimeLosses: number | null;
  pointDifferential: number | null;
  points: number | null;
  pointsAgainst: number | null;
  pointsFor: number | null;
  rank: number | null;
  source: 'espn' | 'mlbstats';
  streak: string | null;
  team: { id: string; name: string; abbreviation: string };
  ties: number | null;
  winningPercentage: string | null;
  wins: number;
}

/** A normalized player record from TheSportsDB. */
export interface NormalizedPlayer {
  birthDate: string | null;
  description: string | null;
  espnId: string | null;
  height: string | null;
  id: string;
  name: string;
  nationality: string | null;
  position: string | null;
  source: 'thesportsdb';
  team: string | null;
  thumbnailUrl: string | null;
  tsdbId: string;
  weight: string | null;
}

/** League routing table — maps league enum values to ESPN/MLB routing info. */
export const LEAGUE_ROUTES: Record<string, LeagueRoute> = {
  nfl: {
    espnSport: 'football',
    espnLeague: 'nfl',
    mlbLeagueId: null,
    theSportsDbLeagueAliases: ['National Football League'],
  },
  nba: {
    espnSport: 'basketball',
    espnLeague: 'nba',
    mlbLeagueId: null,
    theSportsDbLeagueAliases: ['National Basketball Association'],
  },
  mlb: {
    espnSport: 'baseball',
    espnLeague: 'mlb',
    mlbLeagueId: [103, 104],
    theSportsDbLeagueAliases: ['Major League Baseball'],
  },
  nhl: {
    espnSport: 'hockey',
    espnLeague: 'nhl',
    mlbLeagueId: null,
    theSportsDbLeagueAliases: ['National Hockey League'],
  },
  epl: {
    espnSport: 'soccer',
    espnLeague: 'eng.1',
    mlbLeagueId: null,
    theSportsDbLeagueAliases: ['English Premier League'],
  },
  mls: {
    espnSport: 'soccer',
    espnLeague: 'usa.1',
    mlbLeagueId: null,
    theSportsDbLeagueAliases: ['Major League Soccer', 'American Major League Soccer'],
  },
  laliga: {
    espnSport: 'soccer',
    espnLeague: 'esp.1',
    mlbLeagueId: null,
    theSportsDbLeagueAliases: ['Spanish La Liga'],
  },
  bundesliga: {
    espnSport: 'soccer',
    espnLeague: 'ger.1',
    mlbLeagueId: null,
    theSportsDbLeagueAliases: ['German Bundesliga'],
  },
  seriea: {
    espnSport: 'soccer',
    espnLeague: 'ita.1',
    mlbLeagueId: null,
    theSportsDbLeagueAliases: ['Italian Serie A'],
  },
  ligue1: {
    espnSport: 'soccer',
    espnLeague: 'fra.1',
    mlbLeagueId: null,
    theSportsDbLeagueAliases: ['French Ligue 1'],
  },
  ucl: {
    espnSport: 'soccer',
    espnLeague: 'uefa.champions',
    mlbLeagueId: null,
    theSportsDbLeagueAliases: ['UEFA Champions League'],
  },
  ncaaf: { espnSport: 'football', espnLeague: 'college-football', mlbLeagueId: null },
  ncaab: { espnSport: 'basketball', espnLeague: 'mens-college-basketball', mlbLeagueId: null },
};

export const SUPPORTED_LEAGUES = Object.keys(LEAGUE_ROUTES) as [string, ...string[]];
