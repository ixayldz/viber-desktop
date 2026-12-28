import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { userInfo } from 'node:os';
import { join } from 'node:path';
import { type RpcScope, ViberError } from '@viber-desktop/contracts';
import type { TokenStore, VerifiedToken } from '@viber-desktop/db';
import type { ViberPaths } from './paths.js';

// The home folder may let other accounts read, such as the one that sandboxed commands run under.
// With this file they could answer their own permission requests.
export function onlyForMe(path: string) {
  if (process.platform !== 'win32') return chmodSync(path, 0o600);
  const icacls = (...args: string[]) =>
    spawnSync(join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'icacls.exe'), args, {
      windowsHide: true,
      stdio: 'ignore',
    });
  const { USERDOMAIN } = process.env;
  const { username } = userInfo();
  const me = USERDOMAIN ? `${USERDOMAIN}\\${username}` : username;
  icacls(path, '/inheritance:r', '/grant:r', `${me}:F`, '/grant:r', '*S-1-5-18:F');
  try {
    readFileSync(path);
  } catch {
    icacls(path, '/reset');
  }
}
export function ensureLocalToken(paths: ViberPaths, tokenStore: TokenStore): string {
  if (existsSync(paths.localTokenPath)) {
    const existing = readFileSync(paths.localTokenPath, 'utf8').trim();
    if (existing.length > 0 && tokenStore.verifyToken(existing)) {
      onlyForMe(paths.localTokenPath);
      return existing;
    }
  }

  const allScopes: RpcScope[] = ['read', 'control', 'approve', 'admin'];
  const { rawToken } = tokenStore.createToken('local-daemon', allScopes);
  writeFileSync(paths.localTokenPath, rawToken, { encoding: 'utf8', mode: 0o600 });
  try {
    onlyForMe(paths.localTokenPath);
  } catch {
    // The sandbox checks this itself and stays closed.
  }
  return rawToken;
}

export class AuthRateLimiter {
  private readonly failures = new Map<string, number[]>();

  constructor(
    private readonly maxFailuresPerMinute = 10,
    private readonly now: () => number = () => Date.now(),
  ) {}

  checkAllowed(ip: string): void {
    const cutoff = this.now() - 60_000;
    const recent = (this.failures.get(ip) ?? []).filter((ts) => ts > cutoff);
    this.failures.set(ip, recent);
    if (recent.length >= this.maxFailuresPerMinute) {
      throw new ViberError(
        'UNAUTHORIZED',
        'Too many failed authentication attempts; try again in 1 minute',
      );
    }
  }

  recordFailure(ip: string): void {
    const cutoff = this.now() - 60_000;
    const recent = (this.failures.get(ip) ?? []).filter((ts) => ts > cutoff);
    recent.push(this.now());
    this.failures.set(ip, recent);
  }

  reset(ip: string): void {
    this.failures.delete(ip);
  }
}

export function extractBearerToken(authHeader: string | string[] | undefined): string | undefined {
  if (!authHeader) return undefined;
  const raw = Array.isArray(authHeader) ? authHeader[0] : authHeader;
  if (!raw) return undefined;
  const match = raw.match(/^Bearer\s+(.+)$/i);
  return match?.[1]?.trim();
}

export function assertScope(auth: VerifiedToken | null, requiredScope: RpcScope | null): void {
  if (!auth) {
    throw new ViberError('UNAUTHORIZED', 'Authentication required');
  }
  if (requiredScope && !auth.scopes.includes(requiredScope)) {
    throw new ViberError('FORBIDDEN_SCOPE', `Missing required scope: ${requiredScope}`, {
      requiredScope,
    });
  }
}
