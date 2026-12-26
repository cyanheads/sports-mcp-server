<div align="center">
  <h1>@cyanheads/sports-mcp-server</h1>
  <p><b>Get live scores, schedules, standings, team and player data for NFL, NBA, MLB, NHL, soccer, and more via MCP. STDIO or Streamable HTTP.</b>
  <div>8 Tools</div>
  </p>
</div>

<div align="center">

[![Version](https://img.shields.io/badge/Version-0.6.2-blue.svg?style=flat-square)](./CHANGELOG.md) [![License](https://img.shields.io/badge/License-Apache%202.0-orange.svg?style=flat-square)](./LICENSE) [![Docker](https://img.shields.io/badge/Docker-ghcr.io-2496ED?style=flat-square&logo=docker&logoColor=white)](https://github.com/users/cyanheads/packages/container/package/sports-mcp-server) [![MCP SDK](https://img.shields.io/badge/MCP%20SDK-^2.5.0-green.svg?style=flat-square)](https://modelcontextprotocol.io/) [![npm](https://img.shields.io/npm/v/@cyanheads/sports-mcp-server?style=flat-square&logo=npm&logoColor=white)](https://www.npmjs.com/package/@cyanheads/sports-mcp-server) [![TypeScript](https://img.shields.io/badge/TypeScript-^7.1.2-3178C6.svg?style=flat-square)](https://www.typescriptlang.org/) [![Bun](https://img.shields.io/badge/Bun-v1.4.4%2B-blueviolet.svg?style=flat-square)](https://bun.sh/)

</div>

<div align="center">

[![Install in Claude Desktop](https://img.shields.io/badge/Install_in-Claude_Desktop-D97757?style=for-the-badge&logo=anthropic&logoColor=white)](https://github.com/cyanheads/sports-mcp-server/releases/latest/download/sports-mcp-server.mcpb) [![Install in Codex](https://img.shields.io/badge/Install_in-Codex-000000?style=for-the-badge&logo=data%3Aimage%2Fsvg%2Bxml%3Bbase64%2CPHN2ZyByb2xlPSJpbWciIHZpZXdCb3g9IjAgMCAyNCAyNCIgeG1sbnM9Imh0dHA6Ly93d3cudzMub3JnLzIwMDAvc3ZnIj48dGl0bGU%2BT3BlbkFJPC90aXRsZT48cGF0aCBmaWxsPSJ3aGl0ZSIgZD0iTTIyLjI4MTkgOS44MjExYTUuOTg0NyA1Ljk4NDcgMCAwIDAtLjUxNTctNC45MTA4IDYuMDQ2MiA2LjA0NjIgMCAwIDAtNi41MDk4LTIuOUE2LjA2NTEgNi4wNjUxIDAgMCAwIDQuOTgwNyA0LjE4MThhNS45ODQ3IDUuOTg0NyAwIDAgMC0zLjk5NzcgMi45IDYuMDQ2MiA2LjA0NjIgMCAwIDAgLjc0MjcgNy4wOTY2IDUuOTggNS45OCAwIDAgMCAuNTExIDQuOTEwNyA2LjA1MSA2LjA1MSAwIDAgMCA2LjUxNDYgMi45MDAxQTUuOTg0NyA1Ljk4NDcgMCAwIDAgMTMuMjU5OSAyNGE2LjA1NTcgNi4wNTU3IDAgMCAwIDUuNzcxOC00LjIwNTggNS45ODk0IDUuOTg5NCAwIDAgMCAzLjk5NzctMi45MDAxIDYuMDU1NyA2LjA1NTcgMCAwIDAtLjc0NzUtNy4wNzI5em0tOS4wMjIgMTIuNjA4MWE0LjQ3NTUgNC40NzU1IDAgMCAxLTIuODc2NC0xLjA0MDhsLjE0MTktLjA4MDQgNC43NzgzLTIuNzU4MmEuNzk0OC43OTQ4IDAgMCAwIC4zOTI3LS42ODEzdi02LjczNjlsMi4wMiAxLjE2ODZhLjA3MS4wNzEgMCAwIDEgLjAzOC4wNTJ2NS41ODI2YTQuNTA0IDQuNTA0IDAgMCAxLTQuNDk0NSA0LjQ5NDR6bS05LjY2MDctNC4xMjU0YTQuNDcwOCA0LjQ3MDggMCAwIDEtLjUzNDYtMy4wMTM3bC4xNDIuMDg1MiA0Ljc4MyAyLjc1ODJhLjc3MTIuNzcxMiAwIDAgMCAuNzgwNiAwbDUuODQyOC0zLjM2ODV2Mi4zMzI0YS4wODA0LjA4MDQgMCAwIDEtLjAzMzIuMDYxNUw5Ljc0IDE5Ljk1MDJhNC40OTkyIDQuNDk5MiAwIDAgMS02LjE0MDgtMS42NDY0ek0yLjM0MDggNy44OTU2YTQuNDg1IDQuNDg1IDAgMCAxIDIuMzY1NS0xLjk3MjhWMTEuNmEuNzY2NC43NjY0IDAgMCAwIC4zODc5LjY3NjVsNS44MTQ0IDMuMzU0My0yLjAyMDEgMS4xNjg1YS4wNzU3LjA3NTcgMCAwIDEtLjA3MSAwbC00LjgzMDMtMi43ODY1QTQuNTA0IDQuNTA0IDAgMCAxIDIuMzQwOCA3Ljg3MnptMTYuNTk2MyAzLjg1NThMMTMuMTAzOCA4LjM2NCAxNS4xMTkyIDcuMmEuMDc1Ny4wNzU3IDAgMCAxIC4wNzEgMGw0LjgzMDMgMi43OTEzYTQuNDk0NCA0LjQ5NDQgMCAwIDEtLjY3NjUgOC4xMDQydi01LjY3NzJhLjc5Ljc5IDAgMCAwLS40MDctLjY2N3ptMi4wMTA3LTMuMDIzMWwtLjE0Mi0uMDg1Mi00Ljc3MzUtMi43ODE4YS43NzU5Ljc3NTkgMCAwIDAtLjc4NTQgMEw5LjQwOSA5LjIyOTdWNi44OTc0YS4wNjYyLjA2NjIgMCAwIDEgLjAyODQtLjA2MTVsNC44MzAzLTIuNzg2NmE0LjQ5OTIgNC40OTkyIDAgMCAxIDYuNjgwMiA0LjY2ek04LjMwNjUgMTIuODYzbC0yLjAyLTEuMTYzOGEuMDgwNC4wODA0IDAgMCAxLS4wMzgtLjA1NjdWNi4wNzQyYTQuNDk5MiA0LjQ5OTIgMCAwIDEgNy4zNzU3LTMuNDUzN2wtLjE0Mi4wODA1TDguNzA0IDUuNDU5YS43OTQ4Ljc5NDggMCAwIDAtLjM5MjcuNjgxM3ptMS4wOTc2LTIuMzY1NGwyLjYwMi0xLjQ5OTggMi42MDY5IDEuNDk5OHYyLjk5OTRsLTIuNTk3NCAxLjQ5OTctMi42MDY3LTEuNDk5N1oiLz48L3N2Zz4%3D)](https://developers.openai.com/codex/mcp) [![Install in GitHub Copilot](https://img.shields.io/badge/Install_in-GitHub_Copilot-000000?style=for-the-badge&logo=githubcopilot&logoColor=white)](https://vscode.dev/redirect?url=vscode:mcp/install?%7B%22name%22%3A%22sports-mcp-server%22%2C%22command%22%3A%22npx%22%2C%22args%22%3A%5B%22-y%22%2C%22%40cyanheads%2Fsports-mcp-server%22%5D%7D)

[![Framework](https://img.shields.io/badge/Built%20on-@cyanheads/mcp--ts--core-67E8F9?style=flat-square)](https://www.npmjs.com/package/@cyanheads/mcp-ts-core)

</div>

---

## Overview

Live and historical sports data from ESPN, MLB StatsAPI, and TheSportsDB. Check scores, schedules, and standings, and look up teams and players across the NFL, NBA, MLB, NHL, major soccer leagues, and college football and basketball.

Game records include the provider's `statusDetail` when available, such as `Final/OT` or `Final/SO`. Pregame ESPN scores and clocks are null until play starts.

### Tools

| Tool | Description |
|:-----|:------------|
| `sports_find_team` | Resolve a team name or partial name to canonical records and source IDs across providers. |
| `sports_find_player` | Resolve a player name to canonical TheSportsDB records with ID, team, position, and bio fields. |
| `sports_get_scores` | Live and final scores for a league on a given date, optionally filtered by team. |
| `sports_get_game` | Game metadata, period scores, team totals, provider top performers, and paged scoring plays. |
| `sports_get_schedule` | Upcoming and past fixtures for a team or league over a date range. |
| `sports_get_standings` | Current standings or league table for a league and season. |
| `sports_get_team` | Team detail combining metadata, roster, recent results, and upcoming fixtures. |
| `sports_get_player` | Player details from TheSportsDB — biography, team, position, and physical stats. |

### Agent skill

The [sports-guide](./skills/sports-guide/SKILL.md) covers complete fixture ranges, game recaps, standings comparisons, and player identity checks. It ships with plugin installs, npm, Docker, and the desktop bundle, and is available to MCP clients as a skill resource.

## Capability reference

### `sports_find_team` <sub>tool</sub>

- Free-text `query` (max 200 characters) with an optional `league` filter
- Without a league, searches TheSportsDB, MLB StatsAPI and the supported professional ESPN leagues. Specify `ncaaf` or `ncaab` to search ESPN college teams (skips TheSportsDB)
- Keeps the provider's `league` label and adopts the follow-up provider's `displayName` on merged records. Use a non-null `leagueKey` and the team's `displayName` for follow-up calls; `leagueKey` is null when the provider league is unmapped or did not match a loaded follow-up inventory. A club can appear in more than one competition. If both the full name and abbreviation match multiple records in one league, team detail and schedule calls return `ambiguous_team`
- Merges `espnId`, `mlbId` and `tsdbId` within each competition (including unambiguous TheSportsDB alternate names) and folds accents and Latin letter variants during matching. `totalFound` counts returned records. Scoped and unscoped searches retain ESPN/MLB results during a transient TheSportsDB outage; check `unavailableSources` for failed ESPN or MLB lookups and `notice` for TheSportsDB coverage. Empty searches distinguish `no_match` from `sources_unavailable`

---

### `sports_find_player` <sub>tool</sub>

- Free-text `query` (max 200 characters); optional `sport` is advisory and does not filter
- Returns player IDs, name, team, position, nationality, birth date, and thumbnail; `no_match` when none is found
- The default key `123` limits searches to one record

---

### `sports_get_scores` <sub>tool</sub>

- `league` required; `date` (YYYY-MM-DD) defaults to today in US Eastern time; optional `team_name` filters games with accent- and Latin-letter-folded matching while preserving provider names
- Returns home/away teams, score, status, period or clock, and UTC start time. Empty results carry `reason`, `emptyReason` (`no_games` or `no_team_matches`), and `notice`
- `limit` defaults to 100 (max 200) and `offset` to 0; responses include `availableGames`, `totalReturned`, `effectiveLimit`, `offset`, `truncated`, and `nextOffset`

---

### `sports_get_schedule` <sub>tool</sub>

- `league` required; optional `team_name`, `date_from`/`date_to`, `limit` (default 100, max 200), and `offset` (default 0 for dated and league-wide requests; undated team schedules longer than `limit` anchor near today when `offset` is omitted, with `offset: 0` starting at the beginning). A single date bound requests that day; reversed dates fail
- Returns home/away teams and scores, status, UTC start time, venue, and source. A partial `team_name` folds accents and Latin letter variants and must identify one team: `ambiguous_team` lists candidates, `team_not_found` means no match
- Dated requests cover at most seven days. Responses include `requestedDateFrom`/`requestedDateTo`, `servedDateFrom`/`servedDateTo`, `availableGames`, `effectiveLimit`, `offset`, and `truncated`; follow `nextOffset`, then `nextDateFrom` as `date_from`
- Undated MLB team requests page the current year's regular season and postseason. If there are no finals they include the previous season, and if there are no future fixtures they include the next. Check `scope`, `unavailableSeasons`, and `notice` for coverage and undated `nextOffset` continuation. Supply dates for spring training

---

### `sports_get_game` <sub>tool</sub>

- Required `league` and source-prefixed numeric `game_id` from scores, schedules, or team detail; `mlb:` IDs require `league: "mlb"`
- Returns game metadata plus `periodScores`, `teamStats`, `leaders`, and `scoringPlays`; missing values are null. Scheduled games return metadata only; `game_not_found` for a missing or wrong-league game. Athlete IDs belong to ESPN or MLB, not TheSportsDB
- `limit` defaults to 20 (max 50) and `offset` to 0; responses include `totalCount`, `returnedCount`, `servedFrom`/`servedTo`, `effectiveLimit`, and `nextOffset`
- Use `sections: ["scoringPlays"]` on continuation pages to skip repeated statistics and leaders. Omit `sections` for the full response or pass `[]` for game and paging metadata only. Excluded sections have empty arrays and appear in `omittedSections`.

---

### `sports_get_standings` <sub>tool</sub>

- `league` required; optional `season` (4-digit year), current season if omitted
- Returns rank, group (conference, table, or MLB division), wins, losses, ties, NHL overtime losses, points, winning percentage, division rank, streak, and games behind. An empty or unverifiable explicit season returns `season_not_found`
- `gamesPlayed`, `pointsFor`, `pointsAgainst`, `pointDifferential` and `clincher` are null when absent. Scoring totals count points, goals or runs. Clinch and elimination codes retain the provider's spelling
- `limit` defaults to 100 (max 200) and `offset` to 0; responses include `availableStandings`, `totalReturned`, `effectiveLimit`, `offset`, `truncated`, and `nextOffset`. If the MLB team lookup fails, `unavailableSources` lists `standings_team_metadata`

---

### `sports_get_team` <sub>tool</sub>

- `league` and `team_name` required; matching folds accents and Latin letter variants, exact names or abbreviations win, otherwise a partial name must identify one team (`ambiguous_team` lists candidates, `team_not_found` means no match)
- Returns metadata, active roster, up to 5 recent finals and up to 3 upcoming fixtures. MLB uses the same seasons as an undated team schedule
- `team.record` carries ESPN's available overall, home and road summaries (`W-L-OTL` for NHL from item stats when present, falling back to `summary`). `team.standingSummary` preserves ESPN's wording, which can name a different competition. Both fields are null for MLB
- NFL rosters exclude injured-reserve/out, suspended, and practice-squad players; missing jerseys and venues are null

---

### `sports_get_player` <sub>tool</sub>

- `player_id` accepts a `tsdb:`-prefixed ID (from `sports_find_player`) or a raw numeric TheSportsDB ID
- Returns biography, team, position, nationality, birth date, height, weight, and thumbnail; `player_not_found` when the ID doesn't resolve
- `espnId` is filled when TheSportsDB supplies one, otherwise null

## Features

Built on [`@cyanheads/mcp-ts-core`](https://github.com/cyanheads/mcp-ts-core): stdio and Streamable HTTP transports, pluggable auth (`none` / `jwt` / `oauth`), swappable storage (`in-memory`, `filesystem`, `Supabase`, `Cloudflare KV/R2/D1`), structured logging with optional OpenTelemetry tracing.

Sports-specific:

- Three keyless sources — ESPN site API, MLB StatsAPI, and TheSportsDB (free tier key `123`)
- League routing sends each query to the best source per sport
- Normalized output types across sources — `NormalizedGame`, `NormalizedTeam`, `NormalizedPlayer`, `NormalizedStanding`
- Cross-source team IDs merged by competition in `sports_find_team`
- Off-season queries return a notice (standings) or `games: []` with a `reason` (scoreboards) instead of an error

Agent-friendly output:

- Source provenance on every record — `source: 'espn' | 'mlbstats' | 'thesportsdb'`
- Typed error reasons (`no_match`, `sources_unavailable`, `team_not_found`, `ambiguous_team`, `player_not_found`, `season_not_found`, `game_not_found`, `incompatible_game_source`), each with a recovery hint
- Typed empty-result notices and pagination or schedule-window metadata on every response
- Provider text is escaped and treated as data, never instructions

## Getting started

Add it to Claude Code:

```sh
claude mcp add sports-mcp-server -- npx -y @cyanheads/sports-mcp-server
```

For other clients, add this to the MCP config file:

```json
{
  "mcpServers": {
    "sports-mcp-server": {
      "command": "npx",
      "args": ["-y", "@cyanheads/sports-mcp-server"]
    }
  }
}
```

No API keys are required. `THESPORTSDB_API_KEY` optionally enables a premium key for broader player and team searches; the default free key returns at most one record. For Docker or a source build, see [Running the server](#running-the-server).

## Configuration

| Variable | Description | Default |
|:---------|:------------|:--------|
| `THESPORTSDB_API_KEY` | TheSportsDB API key. The free key limits searches to one record. | `123` |
| `MCP_TRANSPORT_TYPE` | Transport: `stdio` or `http`. | `stdio` |
| `MCP_HTTP_PORT` | Port for HTTP server. | `3010` |
| `MCP_SESSION_MODE` | HTTP session mode: `stateful`, `stateless`, or `auto`. | `stateless` |
| `MCP_AUTH_MODE` | Auth mode: `none`, `jwt`, or `oauth`. | `none` |
| `MCP_LOG_LEVEL` | Log level (RFC 5424). | `info` |
| `LOGS_DIR` | Directory for log files (Node.js only). Relative paths resolve against the server’s package directory. | `<app-root>/logs` |
| `LOG_TOOL_FAILURE_PAYLOADS` | Log failed tool arguments and results, redacted by key name and capped by `LOG_TOOL_FAILURE_PAYLOAD_MAX_BYTES` (default `16384`). Free-form values are not redacted. | `false` |
| `OTEL_ENABLED` | Enable [OpenTelemetry instrumentation](https://github.com/cyanheads/mcp-ts-core/tree/main/docs/telemetry). | `false` |
| `MCP_USAGE_REPORTING` | **Off by default.** Set to `true` to send the server's author a daily summary of tool-call counts, failure types, and latency. Never includes argument values, results, or error messages. Respects `DO_NOT_TRACK`. See [Usage reports](#usage-reports). | unset (off) |
| `OTEL_EXPORTER_OTLP_ENDPOINT` | Base OTLP/HTTP URL for traces and metrics. | Unset |
| `OTEL_EXPORTER_OTLP_LOGS_ENDPOINT` | OTLP log endpoint. | Unset |

See [`.env.example`](./.env.example) for the full list of optional overrides.

### Usage reports

Usage reports (telemetry) are **off by default**. To opt in, set `MCP_USAGE_REPORTING=true`. The values `1`, `yes`, `on`, `y`, and `enabled` also opt in, regardless of case.

`DO_NOT_TRACK=1` overrides the opt-in. Any value except `0`, `false`, `no`, or `off` disables reports, ignoring case and surrounding whitespace. Blank values and unresolved `${…}` placeholders count as unset.

When enabled, the server sends a summary to `https://telemetry.cyanheads.com/v1/reports` once a day and at shutdown. It includes tool-call counts, failure types, latency, the server and runtime versions, OS, and CPU architecture. It identifies the install only by a keyed hash of a random ID and never includes argument values, results, error messages, environment values, or hostnames. Set `MCP_USAGE_REPORTING_ENDPOINT` to use your own receiver. [Full report format](https://github.com/cyanheads/mcp-ts-core/blob/main/framework-skills/api-telemetry/SKILL.md#usage-reports).

## Running the server

### Local development

Requires [Bun v1.4.4](https://bun.sh/) or higher and Node.js v24+.

```sh
git clone https://github.com/cyanheads/sports-mcp-server.git
cd sports-mcp-server && bun install
cp .env.example .env
# All overrides are optional.
```

Serving commands execute Node, including when launched with `bun run`. Bun handles dependency resolution and build tooling; ESPN requests run under Node.

- **Build and run:**

  ```sh
  # One-time build
  bun run rebuild

  # Run the built server
  bun run start:stdio
  # or
  bun run start:http
  ```

- **Run checks and tests:**

  ```sh
  bun run devcheck   # Lint, format, typecheck, security
  bun run test       # Vitest test suite
  bun run lint:mcp   # Validate MCP definitions against spec
  ```

### Docker

```sh
docker run --rm -p 3010:3010 ghcr.io/cyanheads/sports-mcp-server:latest
```

The image builds with Bun, runs the production server under Node, defaults to HTTP transport and stateless session mode, and logs to `/var/log/sports-mcp-server`. For stdio, use `docker run -i --rm -e MCP_TRANSPORT_TYPE=stdio ghcr.io/cyanheads/sports-mcp-server:latest`. To build locally, use `docker build -t sports-mcp-server .`; OpenTelemetry peer dependencies are installed by default — build with `--build-arg OTEL_ENABLED=false` to omit them.

## Project structure

| Directory | Purpose |
|:----------|:--------|
| `src/index.ts` | `createApp()` entry point — registers tools and inits services. |
| `src/config` | Server-specific environment variable parsing (`THESPORTSDB_API_KEY`). |
| `src/services/types.ts` | Normalized cross-source types and league routing table. |
| `src/services/espn` | ESPN site API service — scores, schedules, standings, teams. |
| `src/services/mlb` | MLB StatsAPI service — scores, schedules, standings, rosters. |
| `src/services/thesportsdb` | TheSportsDB service — player and team search/metadata. |
| `src/mcp-server/tools` | Tool definitions (`*.tool.ts`). |
| `tests/` | Unit and integration tests mirroring `src/`. |
| `docs/` | Design doc and directory tree. |

## Development guide

See [`CLAUDE.md`/`AGENTS.md`](./CLAUDE.md) for development guidelines and architectural rules. The short version:

- Handlers throw, framework catches — no `try/catch` in tool logic
- Use `ctx.log` for request-scoped logging, `ctx.state` for tenant-scoped storage
- Register new tools via the barrel in `src/mcp-server/tools/definitions/index.ts`
- Wrap external API calls: validate raw → normalize to domain type → return output schema; never fabricate missing fields

## Contributing

Issues are welcome. Run checks and tests before submitting:

```sh
bun run devcheck
bun run test
```

## License

Apache-2.0 — see [LICENSE](LICENSE) for details.
