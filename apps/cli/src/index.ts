#!/usr/bin/env node
import { AntigravityAdapter } from '@viber-desktop/adapter-acp';
import { ClaudeAdapter } from '@viber-desktop/adapter-claude';
import { CodexAdapter } from '@viber-desktop/adapter-codex';
import { spawn } from 'cross-spawn';
import { formatDoctorTable, runDoctor } from './doctor.js';
import { local } from './local.js';

export async function main(argv: string[]): Promise<number> {
  const [command, ...rest] = argv;

  if (!command || command === '--help' || command === '-h') {
    console.log(
      [
        'Viber Desktop CLI',
        '',
        'Kullanım:',
        '  viber-desktop up | daemon [--port 7420] | stop',
        '  viber-desktop run "<görev>" [--project yol] [--provider codex|mock|claude|acp] [--model id] [--mode supervised|auto_edits|auto|read_only] [--plan] [--local] [--trust] [--wait]',
        '  viber-desktop memory status | sync [--project yol]',
        '  viber-desktop gc',
        '  viber-desktop doctor [--json] [--strict]',
        '  viber-desktop login codex|claude|gemini',
      ].join('\n'),
    );
    return 0;
  }

  if (['up', 'stop', 'daemon', 'run', 'gc', 'memory'].includes(command)) {
    try {
      return await local(command, rest);
    } catch (e) {
      console.error(e instanceof Error ? e.message : 'CLI error');
      return 1;
    }
  }
  if (command === 'login') {
    const adapter =
      rest[0] === 'codex'
        ? new CodexAdapter()
        : rest[0] === 'claude'
          ? new ClaudeAdapter()
          : rest[0] === 'gemini'
            ? new AntigravityAdapter()
            : null;
    if (!adapter) return 2;
    const [bin, ...args] = adapter.login;
    if (!bin) return 2;
    return await new Promise<number>((resolve) => {
      const child = spawn(bin, args, { shell: false, stdio: 'inherit' });
      child.once('error', () => {
        console.error(bin + ' bulunamadı');
        resolve(1);
      });
      child.once('close', (code) => resolve(code ?? 1));
    });
  }
  if (command === 'doctor') {
    const asJson = rest.includes('--json');
    const strict = rest.includes('--strict');
    const report = await runDoctor();

    if (asJson) {
      console.log(JSON.stringify(report, null, 2));
    } else {
      console.log(formatDoctorTable(report));
    }

    if (!report.ok) {
      return 1;
    }
    if (strict && report.checks.some((c) => !c.installed)) {
      return 1;
    }
    return 0;
  }

  console.error(`Bilinmeyen komut: ${command}`);
  return 2;
}

const isDirectRun =
  process.argv[1] !== undefined &&
  (process.argv[1].endsWith('index.js') || process.argv[1].endsWith('viber-desktop'));

if (isDirectRun) {
  const code = await main(process.argv.slice(2));
  process.exitCode = code;
}
