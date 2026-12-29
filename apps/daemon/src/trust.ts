import { createHash } from 'node:crypto';
import { existsSync, lstatSync, readFileSync, realpathSync } from 'node:fs';
import { isAbsolute, join, relative } from 'node:path';
import { type KeptProofs, type PolicyRule, ViberError } from '@viber-desktop/contracts';
import { memorySource, withoutHashes } from '@viber-desktop/memory';
import { PROOFS_FILE, parseProofs } from './kept-proofs.js';
import { PROJECT_RULES, parseRules } from './policy-rules.js';
import { parseConfig, SETUP_FILE, setupFrom } from './project-setup.js';

const configFiles = [
  SETUP_FILE,
  PROOFS_FILE,
  PROJECT_RULES,
  '.viber-desktop/mcp.json',
  '.mcp.json',
  '.claude/settings.json',
  '.claude/settings.local.json',
  '.codex/config.toml',
  '.gemini/settings.json',
  '.agents/settings.json',
];
function inspectTrust(root: string, memoryRoot: string) {
  const memory = memorySource(memoryRoot);
  const hash = createHash('sha256');
  const files: string[] = [];
  let setup = setupFrom();
  let rules: PolicyRule[] = [];
  let proofs: KeptProofs['sets'] = [];
  for (const name of configFiles) {
    // These are only ever read from the project itself, so a worktree may lack them.
    const base = name === SETUP_FILE || name === PROOFS_FILE ? memoryRoot : root;
    const path = join(base, name);
    if (!existsSync(path)) continue;
    const rel = relative(realpathSync.native(base), realpathSync.native(path));
    const stat = lstatSync(path);
    if (!stat.isFile() || stat.size > 1024 * 1024 || isAbsolute(rel) || rel.startsWith('..'))
      throw new ViberError('POLICY_DENIED', 'Invalid project configuration: ' + name);
    files.push(name);
    const data = readFileSync(path);
    if (name === SETUP_FILE) setup = setupFrom(parseConfig(data.toString('utf8')));
    if (name === PROOFS_FILE) proofs = parseProofs(data.toString('utf8')).sets;
    if (name === PROJECT_RULES) rules = parseRules(data.toString('utf8'), name);
    hash.update(JSON.stringify([name, stat.size])).update(data);
  }
  if (memory.context) {
    if (memory.project.trim()) files.push('.viber-desktop/memory/project.md');
    if (memory.conventions.trim()) files.push('.viber-desktop/memory/conventions.md');
    hash.update(JSON.stringify(['memory', withoutHashes(memory.context)]));
  }
  if (memory.knowledge.trim()) {
    files.push('.viber-desktop/memory/knowledge.md');
    hash.update(JSON.stringify(['knowledge', withoutHashes(memory.knowledge)]));
  }
  const { context, knowledge } = memory;
  return { fingerprint: hash.digest('hex'), files, context, knowledge, setup, rules, proofs };
}
export function fingerprint(root: string) {
  const { fingerprint, files, setup, rules, proofs } = inspectTrust(root, root);
  const { commands, verify, copy, passthrough } = setup;
  const allows = rules.filter((r) => r.decision === 'allow').map((r) => r.match);
  return {
    fingerprint,
    files,
    setup: { commands, verify, copy, passthrough },
    allows,
    proofs: proofs.flatMap((s) =>
      s.checks.map((c) => `${c.text}: ${c.command}${c.expect ? ` → ${c.expect}` : ''}`),
    ),
  };
}
function check(info: ReturnType<typeof inspectTrust>, approved?: string) {
  if (info.fingerprint !== approved)
    throw new ViberError('POLICY_DENIED', 'Review project configuration before running a provider');
}
// The notes and rules come from the same bytes that were checked.
export function requireTrust(root: string, approved?: string, memoryRoot = root) {
  const info = inspectTrust(root, memoryRoot);
  check(info, approved);
  return { context: info.context, knowledge: info.knowledge, rules: info.rules };
}
// The returned commands come from the same bytes that were checked.
export function trustedSetup(root: string, approved?: string) {
  const info = inspectTrust(root, root);
  const { setup, proofs } = info;
  if (setup.commands.length || setup.verify.length || setup.copy.length || proofs.length)
    check(info, approved);
  return { ...setup, proofs };
}
