import { createHash, randomBytes } from 'node:crypto';
import { createPrefixedId, type RpcScope, type TokenRecord } from '@viber-desktop/contracts';
import { desc, eq, isNull } from 'drizzle-orm';
import type { ViberDatabase } from './migrate.js';
import { tokensTable } from './schema.js';

export function hashToken(rawToken: string): string {
  return createHash('sha256').update(rawToken, 'utf8').digest('hex');
}

export function generateRawToken(): string {
  return `vbd_${randomBytes(24).toString('base64url')}`;
}

export interface VerifiedToken {
  id: TokenRecord['id'];
  label: string;
  scopes: RpcScope[];
}

export class TokenStore {
  constructor(private readonly db: ViberDatabase) {}

  createToken(
    label: string,
    scopes: RpcScope[],
    nowMs: number = Date.now(),
    rawTokenOverride?: string,
  ): { rawToken: string; record: TokenRecord } {
    const id = createPrefixedId('tok', nowMs);
    const rawToken = rawTokenOverride ?? generateRawToken();
    const hash = hashToken(rawToken);
    this.db
      .insert(tokensTable)
      .values({
        id,
        hash,
        label,
        scopes: JSON.stringify(scopes),
        createdAt: nowMs,
      })
      .run();
    return {
      rawToken,
      record: {
        id,
        label,
        scopes,
        createdAt: nowMs,
      },
    };
  }

  verifyToken(rawToken: string, nowMs: number = Date.now()): VerifiedToken | null {
    const hash = hashToken(rawToken);
    const row = this.db.select().from(tokensTable).where(eq(tokensTable.hash, hash)).get();

    if (!row || row.revokedAt !== null) {
      return null;
    }

    this.db.update(tokensTable).set({ lastUsedAt: nowMs }).where(eq(tokensTable.id, row.id)).run();

    return {
      id: row.id as TokenRecord['id'],
      label: row.label,
      scopes: JSON.parse(row.scopes) as RpcScope[],
    };
  }

  listTokens(): TokenRecord[] {
    return this.db
      .select()
      .from(tokensTable)
      .orderBy(desc(tokensTable.createdAt))
      .all()
      .map((row) => ({
        id: row.id as TokenRecord['id'],
        label: row.label,
        scopes: JSON.parse(row.scopes) as RpcScope[],
        createdAt: row.createdAt,
        ...(row.lastUsedAt !== null ? { lastUsedAt: row.lastUsedAt } : {}),
        ...(row.revokedAt !== null ? { revokedAt: row.revokedAt } : {}),
      }));
  }

  hasActiveAdminToken(): boolean {
    const rows = this.db.select().from(tokensTable).where(isNull(tokensTable.revokedAt)).all();
    return rows.some((r) => {
      const scopes = JSON.parse(r.scopes) as RpcScope[];
      return scopes.includes('admin');
    });
  }

  revokeToken(tokenId: string, nowMs: number = Date.now()): boolean {
    const row = this.db.select().from(tokensTable).where(eq(tokensTable.id, tokenId)).get();
    if (!row) return false;
    this.db.update(tokensTable).set({ revokedAt: nowMs }).where(eq(tokensTable.id, tokenId)).run();
    return true;
  }
}
