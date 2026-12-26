# Changelog

All notable changes to this project. Each entry links to its full per-version file in [changelog/](changelog/).

## [0.6.3](changelog/0.6.x/0.6.3.md) — 2026-12-26

Fix team-name accent folding, follow-up displayName linking, scoped TheSportsDB outage fallback, undated schedule anchoring, NHL W-L-OTL records, and typecheck tests in devcheck.

## [0.6.2](changelog/0.6.x/0.6.2.md) — 2026-12-25

Find professional teams across leagues, compare scoring totals, and follow MLB schedules through the off-season.

## [0.6.1](changelog/0.6.x/0.6.1.md) — 2026-11-20 · 🛡️ Security

Game records show provider status detail, and scoring-play pages can return only the requested sections.

## [0.6.0](changelog/0.6.x/0.6.0.md) — 2026-10-30

Sports research guide and restored player search

## [0.5.0](changelog/0.5.x/0.5.0.md) — 2026-10-17 · ⚠️ Breaking

Correct sports records and page league results

## [0.4.0](changelog/0.4.x/0.4.0.md) — 2026-10-13

Game detail, standings, and roster fixes

## [0.3.0](changelog/0.3.x/0.3.0.md) — 2026-10-13 · ⚠️ Breaking

Bounded schedules and precise team selection

## [0.2.3](changelog/0.2.x/0.2.3.md) — 2026-09-30

ESPN, MLB StatsAPI, and TheSportsDB requests now abort stalled responses at 10 seconds per attempt within a 30-second retry budget, and upstream HTTP errors keep their status-mapped codes instead of collapsing to ServiceUnavailable or an unknown-league error.

## [0.2.2](changelog/0.2.x/0.2.2.md) — 2026-09-21

MCP_SESSION_MODE unset or blank now serves stateless via createApp's sessionMode option, and mcp-ts-core moves to ^0.13.6

## [0.2.1](changelog/0.2.x/0.2.1.md) — 2026-08-30

Provider-aware league schedules and TheSportsDB team metadata fixes.

## [0.2.0](changelog/0.2.x/0.2.0.md) — 2026-08-30 · ⚠️ Breaking

Required player and team selectors reject whitespace-only input; player biographies remain complete in formatted responses.

## [0.1.4](changelog/0.1.x/0.1.4.md) — 2026-08-21

MCP SDK v2 serving and strict tool inputs via mcp-ts-core ^0.12.3; standings off-season notice moves to an enrichment trailer; player source-line format parity; TypeScript 7 build; supply-chain guard; community health files

## [0.1.3](changelog/0.1.x/0.1.3.md) — 2026-06-12

Adopt mcp-ts-core ^0.10.6, post-pack MCPB bundle cleaner, packaging and identity lint guards, Docker healthcheck, hyphenated display identity

## [0.1.2](changelog/0.1.x/0.1.2.md) — 2026-06-06

Off-season standings notice, sport filter documented as advisory, recovery hints in all error responses, team ID merge-dedup

## [0.1.1](changelog/0.1.x/0.1.1.md) — 2026-06-05 · 🛡️ Security

Initial public release — 7 sports tools over ESPN, MLB StatsAPI, and TheSportsDB with input validation hardening across all tools
