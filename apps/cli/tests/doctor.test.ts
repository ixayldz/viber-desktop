import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { formatDoctorTable, runDoctor } from '../src/doctor.js';

const tempDirs: string[] = [];

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

describe('viber-desktop doctor', () => {
  it('reports all tools missing when PATH points to an empty directory', async () => {
    const emptyDir = mkdtempSync(join(tmpdir(), 'viber-desktop-empty-path-'));
    tempDirs.push(emptyDir);

    const env: NodeJS.ProcessEnv = {
      ...process.env,
      PATH: emptyDir,
      Path: emptyDir,
    };

    const report = await runDoctor({ env, homeDir: emptyDir, timeoutMs: 1500 });
    expect(report.ok).toBe(false);

    const gitCheck = report.checks.find((c) => c.id === 'git');
    const codexCheck = report.checks.find((c) => c.id === 'codex');
    const claudeCheck = report.checks.find((c) => c.id === 'claude');
    const opencodeCheck = report.checks.find((c) => c.id === 'opencode');

    expect(gitCheck?.installed).toBe(false);
    expect(codexCheck?.installed).toBe(false);
    expect(claudeCheck?.installed).toBe(false);
    expect(opencodeCheck?.installed).toBe(false);

    const table = formatDoctorTable(report);
    expect(table).toContain('EKSIK (zorunlu)');
    expect(table).toContain('Git');
    expect(table).toContain('OpenCode (ACP)');
  });

  it('detects installed node and git on the system PATH', { timeout: 15_000 }, async () => {
    const report = await runDoctor({ timeoutMs: 8000 });
    const nodeCheck = report.checks.find((c) => c.id === 'node');
    const gitCheck = report.checks.find((c) => c.id === 'git');

    expect(nodeCheck?.installed).toBe(true);
    expect(nodeCheck?.meetsMinVersion).toBe(true);
    expect(gitCheck?.installed).toBe(true);
    expect(gitCheck?.meetsMinVersion).toBe(true);
    expect(report.ok).toBe(true);
  });
});
