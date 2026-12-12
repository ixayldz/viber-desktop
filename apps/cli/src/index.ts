#!/usr/bin/env node
import { formatDoctorTable, runDoctor } from './doctor.js';

export async function main(argv: string[]): Promise<number> {
  const [command, ...rest] = argv;

  if (!command || command === '--help' || command === '-h') {
    console.log(['Dümen CLI', '', 'Kullanım:', '  dumen doctor [--json] [--strict]'].join('\n'));
    return 0;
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
  (process.argv[1].endsWith('index.js') || process.argv[1].endsWith('dumen'));

if (isDirectRun) {
  const code = await main(process.argv.slice(2));
  process.exitCode = code;
}
