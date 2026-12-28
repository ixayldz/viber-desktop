import { readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { type AppSettings, AppSettingsSchema } from '@viber-desktop/contracts';

const file = (home: string) => join(home, 'settings.json');
// A file that cannot be read counts as empty: the defaults only ask more often.
export function readSettings(home: string): AppSettings {
  try {
    return AppSettingsSchema.parse(JSON.parse(readFileSync(file(home), 'utf8')));
  } catch {
    return AppSettingsSchema.parse({});
  }
}
export function saveSettings(home: string, settings: AppSettings) {
  const next = file(home);
  writeFileSync(`${next}.tmp`, `${JSON.stringify(settings, null, 2)}\n`, 'utf8');
  renameSync(`${next}.tmp`, next);
  return settings;
}
