/**
 * @fileoverview Check opt-in and opt-out at startup without making a tool call or sending a report.
 * @module tests/packaging/usage-reporting.test
 */
import { execFile } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';

describe.each([
  [{}, false],
  [{ MCP_USAGE_REPORTING: 'true' }, true],
  [{ MCP_USAGE_REPORTING: 'true', DO_NOT_TRACK: '1' }, false],
])('usage reporting with %j', (settings, enabled) => {
  let stderr: string;
  beforeAll(async () => {
    const cwd = mkdtempSync(join(tmpdir(), 'sports-usage-'));
    try {
      stderr = await new Promise<string>((resolveOutput, reject) => {
        const child = execFile(
          process.execPath,
          [resolve('dist/index.js')],
          {
            cwd,
            env: { MCP_TRANSPORT_TYPE: 'stdio', XDG_CONFIG_HOME: cwd, ...settings },
            encoding: 'utf8',
            timeout: 10_000,
          },
          (error, _, output) => (error ? reject(error) : resolveOutput(output)),
        );
        child.stdin?.end();
      });
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  });

  it('announces the configured receiver only when enabled', () => {
    expect(stderr.includes('Usage reporting is on')).toBe(enabled);
    if (enabled) expect(stderr).toContain('https://telemetry.cyanheads.com/v1/reports');
  });
});
