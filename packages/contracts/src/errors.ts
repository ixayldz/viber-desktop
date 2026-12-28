import { z } from 'zod';

export const ViberErrorCodeSchema = z.enum([
  'UNAUTHORIZED',
  'FORBIDDEN_SCOPE',
  'NOT_FOUND',
  'INVALID_STATE',
  'PROVIDER_UNAVAILABLE',
  'POLICY_DENIED',
  'GIT_ERROR',
  'VALIDATION',
]);

export type ViberErrorCode = z.infer<typeof ViberErrorCodeSchema>;

const JSON_RPC_CODE_MAP: Record<ViberErrorCode, number> = {
  UNAUTHORIZED: -32001,
  FORBIDDEN_SCOPE: -32003,
  NOT_FOUND: -32004,
  INVALID_STATE: -32009,
  PROVIDER_UNAVAILABLE: -32010,
  POLICY_DENIED: -32011,
  GIT_ERROR: -32012,
  VALIDATION: -32602,
};

export class ViberError extends Error {
  readonly code: ViberErrorCode;
  readonly details?: Record<string, unknown>;

  constructor(code: ViberErrorCode, message: string, details?: Record<string, unknown>) {
    super(message);
    this.name = 'ViberError';
    this.code = code;
    this.details = details;
  }
}

export function isViberError(err: unknown): err is ViberError {
  return err instanceof ViberError;
}

export interface JsonRpcErrorObject {
  code: number;
  message: string;
  data: {
    viberCode: ViberErrorCode;
    details?: Record<string, unknown>;
  };
}

export function toJsonRpcError(err: unknown): JsonRpcErrorObject {
  if (isViberError(err)) {
    return {
      code: JSON_RPC_CODE_MAP[err.code],
      message: err.message,
      data: {
        viberCode: err.code,
        ...(err.details ? { details: err.details } : {}),
      },
    };
  }
  const message = err instanceof Error ? err.message : 'Internal error';
  return {
    code: -32603,
    message,
    data: {
      viberCode: 'INVALID_STATE',
    },
  };
}
