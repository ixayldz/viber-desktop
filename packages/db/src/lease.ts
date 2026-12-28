import { ViberError } from '@viber-desktop/contracts';
import Database from 'better-sqlite3';

// OS file locks release automatically even on a hard crash. Never infer ownership from a PID.
export function acquireLease(path: string) {
  const lease = new Database(path, { timeout: 0 });
  try {
    lease.exec('BEGIN IMMEDIATE');
  } catch (error) {
    lease.close();
    if ((error as { code?: string }).code === 'SQLITE_BUSY')
      throw new ViberError('INVALID_STATE', 'Daemon already running for this home');
    throw error;
  }
  return () => {
    lease.close();
  };
}
