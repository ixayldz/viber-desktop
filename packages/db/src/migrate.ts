import { existsSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import Database from 'better-sqlite3';
import { type BetterSQLite3Database, drizzle } from 'drizzle-orm/better-sqlite3';
import { migrate } from 'drizzle-orm/better-sqlite3/migrator';
import * as schema from './schema.js';

export type ViberDatabase = BetterSQLite3Database<typeof schema>;

export interface OpenedDatabase {
  sqlite: Database.Database;
  db: ViberDatabase;
  close: () => void;
}

export function resolveMigrationsDir(): string {
  const here = dirname(fileURLToPath(import.meta.url));
  const candidate = join(here, '..', 'drizzle');
  if (existsSync(candidate)) {
    return candidate;
  }
  return join(here, '..', '..', 'drizzle');
}

export function openDatabase(
  dbPath: string,
  options: { migrationsFolder?: string } = {},
): OpenedDatabase {
  if (dbPath !== ':memory:') {
    mkdirSync(dirname(dbPath), { recursive: true });
  }

  const sqlite = new Database(dbPath);
  sqlite.pragma('journal_mode = WAL');
  sqlite.pragma('synchronous = NORMAL');
  sqlite.pragma('busy_timeout = 5000');
  sqlite.pragma('foreign_keys = ON');

  const db = drizzle(sqlite, { schema });
  const migrationsFolder = options.migrationsFolder ?? resolveMigrationsDir();
  migrate(db, { migrationsFolder });

  return {
    sqlite,
    db,
    close: () => {
      sqlite.close();
    },
  };
}
