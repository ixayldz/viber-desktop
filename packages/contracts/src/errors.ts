import { z } from 'zod';

export const DumenErrorCodeSchema = z.enum([
  'UNAUTHORIZED',
  'FORBIDDEN_SCOPE',
  'NOT_FOUND',
  'INVALID_STATE',
  'PROVIDER_UNAVAILABLE',
  'POLICY_DENIED',
  'GIT_ERROR',
  'VALIDATION',
]);

export type DumenErrorCode = z.infer<typeof DumenErrorCodeSchema>;

const JSON_RPC_CODE_MAP: Record<DumenErrorCode, number> = {
  UNAUTHORIZED: -32001,
  FORBIDDEN_SCOPE: -32003,
  NOT_FOUND: -32004,
  INVALID_STATE: -32009,
  PROVIDER_UNAVAILABLE: -32010,
  POLICY_DENIED: -32011,
  GIT_ERROR: -32012,
  VALIDATION: -32602,
};

export class DumenError extends Error {
  readonly code: DumenErrorCode;
  readonly details?: Record<string, unknown>;

  constructor(code: DumenErrorCode, message: string, details?: Record<string, unknown>) {
    super(message);
    this.name = 'DumenError';
    this.code = code;
    this.details = details;
  }
}

export function isDumenError(err: unknown): err is DumenError {
  return err instanceof DumenError;
}

export interface JsonRpcErrorObject {
  code: number;
  message: string;
  data: {
    dumenCode: DumenErrorCode;
    details?: Record<string, unknown>;
  };
}

export function toJsonRpcError(err: unknown): JsonRpcErrorObject {
  if (isDumenError(err)) {
    return {
      code: JSON_RPC_CODE_MAP[err.code],
      message: err.message,
      data: {
        dumenCode: err.code,
        ...(err.details ? { details: err.details } : {}),
      },
    };
  }
  const message = err instanceof Error ? err.message : 'Internal error';
  return {
    code: -32603,
    message,
    data: {
      dumenCode: 'INVALID_STATE',
    },
  };
}
