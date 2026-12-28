import { chmodSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { DumenError, type RpcScope } from '@dumen/contracts';
import type { TokenStore, VerifiedToken } from '@dumen/db';
import type { DumenPaths } from './paths.js';

export function ensureLocalToken(paths: DumenPaths, tokenStore: TokenStore): string {
  if (existsSync(paths.localTokenPath)) {
    const existing = readFileSync(paths.localTokenPath, 'utf8').trim();
    if (existing.length > 0 && tokenStore.verifyToken(existing)) {
      return existing;
    }
  }

  const allScopes: RpcScope[] = ['read', 'control', 'approve', 'admin'];
  const { rawToken } = tokenStore.createToken('local-daemon', allScopes);
  writeFileSync(paths.localTokenPath, rawToken, { encoding: 'utf8', mode: 0o600 });
  try {
    chmodSync(paths.localTokenPath, 0o600);
  } catch {
    // Best-effort on Windows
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
      throw new DumenError(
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
    throw new DumenError('UNAUTHORIZED', 'Authentication required');
  }
  if (requiredScope && !auth.scopes.includes(requiredScope)) {
    throw new DumenError('FORBIDDEN_SCOPE', `Missing required scope: ${requiredScope}`, {
      requiredScope,
    });
  }
}
