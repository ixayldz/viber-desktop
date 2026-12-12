import { ulid } from 'ulid';
import { z } from 'zod';

export const ID_PREFIXES = {
  project: 'prj',
  thread: 'thr',
  turn: 'trn',
  item: 'itm',
  approval: 'apr',
  checkpoint: 'cpt',
  artifact: 'art',
  comment: 'cmt',
  run: 'run',
  automation: 'aut',
  token: 'tok',
  subscription: 'sub',
  automationRun: 'arn',
  evalResult: 'evl',
  upload: 'upl',
  terminal: 'trm',
} as const;

export type IdEntity = keyof typeof ID_PREFIXES;
export type IdPrefix = (typeof ID_PREFIXES)[IdEntity];

const ULID_PATTERN = '[0-9A-HJKMNP-TV-Z]{26}';

export function createPrefixedId<P extends IdPrefix>(prefix: P, nowMs?: number): `${P}_${string}` {
  const raw = ulid(nowMs);
  return `${prefix}_${raw}`;
}

export function createIdFactory(
  now: () => number = () => Date.now(),
): <P extends IdPrefix>(prefix: P) => `${P}_${string}` {
  return (prefix) => createPrefixedId(prefix, now());
}

export function prefixedIdSchema<P extends IdPrefix>(prefix: P) {
  const regex = new RegExp(`^${prefix}_${ULID_PATTERN}$`);
  return z
    .string()
    .regex(regex, `Invalid ${prefix}_ ULID identifier`) as z.ZodType<`${P}_${string}`>;
}

export const ProjectIdSchema = prefixedIdSchema('prj');
export const ThreadIdSchema = prefixedIdSchema('thr');
export const TurnIdSchema = prefixedIdSchema('trn');
export const ItemIdSchema = prefixedIdSchema('itm');
export const ApprovalIdSchema = prefixedIdSchema('apr');
export const CheckpointIdSchema = prefixedIdSchema('cpt');
export const ArtifactIdSchema = prefixedIdSchema('art');
export const CommentIdSchema = prefixedIdSchema('cmt');
export const RunIdSchema = prefixedIdSchema('run');
export const AutomationIdSchema = prefixedIdSchema('aut');
export const TokenIdSchema = prefixedIdSchema('tok');
export const UploadIdSchema = prefixedIdSchema('upl');
export const TerminalIdSchema = prefixedIdSchema('trm');

export type ProjectId = z.infer<typeof ProjectIdSchema>;
export type ThreadId = z.infer<typeof ThreadIdSchema>;
export type TurnId = z.infer<typeof TurnIdSchema>;
export type ItemId = z.infer<typeof ItemIdSchema>;
export type ApprovalId = z.infer<typeof ApprovalIdSchema>;
export type CheckpointId = z.infer<typeof CheckpointIdSchema>;
export type ArtifactId = z.infer<typeof ArtifactIdSchema>;
export type CommentId = z.infer<typeof CommentIdSchema>;
export type RunId = z.infer<typeof RunIdSchema>;
export type AutomationId = z.infer<typeof AutomationIdSchema>;
export type TokenId = z.infer<typeof TokenIdSchema>;
export type UploadId = z.infer<typeof UploadIdSchema>;
export type TerminalId = z.infer<typeof TerminalIdSchema>;
