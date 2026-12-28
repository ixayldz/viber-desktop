import { createHash, randomBytes } from 'node:crypto';
import { resolve } from 'node:path';
import {
  PolicyFileSchema,
  type PolicyRule,
  type PolicyStatus,
  type PolicyTestResult,
  ViberError,
} from '@viber-desktop/contracts';
import { readProjectFile, writeProjectFile } from '@viber-desktop/memory';
import { commandGuard, compile, evaluateRules } from '@viber-desktop/policy';
import { isPlainJson, parseJsonc } from './project-setup.js';

// The person's rules live outside every project, so no agent can grant itself anything.
const PERSONAL = 'policy.jsonc';
export const PROJECT_RULES = '.viber-desktop/policy.jsonc';

export function parseRules(text: string, name: string): PolicyRule[] {
  const { rules } = parseJsonc(text, PolicyFileSchema, name);
  for (const rule of rules)
    try {
      compile(rule);
    } catch {
      throw new ViberError('POLICY_DENIED', `Invalid permission rule in ${name}: ${rule.id}`);
    }
  return rules;
}
const samePath = (a: string, b: string) => {
  const [x, y] = [resolve(a), resolve(b)];
  return process.platform === 'win32' ? x.toLowerCase() === y.toLowerCase() : x === y;
};
const appliesTo = (rule: PolicyRule, root: string) => !rule.project || samePath(rule.project, root);
function load(home: string) {
  const raw = readProjectFile(home, PERSONAL);
  return { raw, rules: raw === undefined ? [] : parseRules(raw, PERSONAL) };
}
const revisionOf = (raw: string | undefined) =>
  createHash('sha256')
    .update(raw ?? '')
    .digest('hex');

// Undefined when the file cannot be read. Then nothing is allowed without asking.
export function personalRules(home: string, root: string): PolicyRule[] | undefined {
  try {
    return load(home).rules.filter((rule) => appliesTo(rule, root));
  } catch {
    return undefined;
  }
}
export function policyStatus(home: string, root: string): PolicyStatus {
  const errors: string[] = [];
  const attempt = <T>(read: () => T, fallback: T) => {
    try {
      return read();
    } catch (error) {
      errors.push(error instanceof Error ? error.message : String(error));
      return fallback;
    }
  };
  const raw = attempt(() => readProjectFile(home, PERSONAL), undefined);
  return {
    revision: revisionOf(raw),
    editable: raw === undefined || isPlainJson(raw),
    personal: attempt(() => load(home).rules.filter((rule) => appliesTo(rule, root)), []),
    repository: attempt(() => {
      const text = readProjectFile(root, PROJECT_RULES);
      return text === undefined ? [] : parseRules(text, PROJECT_RULES);
    }, []),
    errors,
  };
}
function store(home: string, raw: string | undefined, rules: PolicyRule[]) {
  if (raw !== undefined && !isPlainJson(raw))
    throw new ViberError('INVALID_STATE', `${PERSONAL} contains comments. Edit it by hand.`);
  const text = `${JSON.stringify({ rules }, null, 2)}\n`;
  parseRules(text, PERSONAL);
  writeProjectFile(home, PERSONAL, text, raw);
}
// Replaces the rules that apply to this project. Rules of other projects stay.
export function savePolicy(home: string, root: string, revision: string, next: PolicyRule[]) {
  const { raw, rules } = load(home);
  if (revisionOf(raw) !== revision)
    throw new ViberError('INVALID_STATE', 'Rules changed. Reload before saving.');
  store(home, raw, [...rules.filter((rule) => !appliesTo(rule, root)), ...next]);
}
export function allowInProject(
  home: string,
  root: string,
  added: Array<Pick<PolicyRule, 'kind' | 'match'>>,
) {
  const { raw, rules } = load(home);
  const known = (rule: Pick<PolicyRule, 'kind' | 'match'>) =>
    rules.some(
      (r) =>
        r.kind === rule.kind &&
        r.match === rule.match &&
        r.decision === 'allow' &&
        appliesTo(r, root),
    );
  const fresh = added
    .filter((rule) => !known(rule))
    .map((rule) => ({
      id: `allow-${randomBytes(4).toString('hex')}`,
      ...rule,
      decision: 'allow' as const,
      project: root,
    }));
  if (fresh.length) store(home, raw, [...rules, ...fresh]);
}
// "What would happen to this command?"
export function testCommand(home: string, root: string, command: string): PolicyTestResult {
  const guard = commandGuard(command);
  if (guard)
    return {
      decision: 'deny',
      matches: [{ id: guard.id, decision: 'deny', subject: command, reason: guard.reason }],
    };
  const { personal, repository, errors } = policyStatus(home, root);
  const request = {
    kind: 'command' as const,
    summary: command,
    command,
    cwd: root,
    options: ['allow_once' as const],
    providerRef: null,
  };
  const { decision, matches } = evaluateRules(request, [...personal, ...repository], root);
  return { decision: errors.length ? 'ask' : (decision ?? 'ask'), matches };
}
