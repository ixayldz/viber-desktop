import { type PullRequestResult, type PushResult, ViberError } from '@viber-desktop/contracts';
import { spawn } from 'cross-spawn';

export type RunGh = (args: string[], cwd: string) => Promise<string>;
// The GitHub CLI uses its own sign-in. Viber Desktop never reads that token.
export const runGh: RunGh = (args, cwd) =>
  new Promise((resolve, reject) => {
    const child = spawn('gh', args, {
      cwd,
      windowsHide: true,
      env: { ...process.env, GH_PROMPT_DISABLED: '1' },
    });
    let out = '';
    let err = '';
    child.stdout?.setEncoding('utf8').on('data', (s) => {
      out += s;
    });
    child.stderr?.setEncoding('utf8').on('data', (s) => {
      err += s;
    });
    child.once('error', reject);
    child.once('close', (code) =>
      code ? reject(new ViberError('GIT_ERROR', err.slice(0, 500) || 'gh failed')) : resolve(out),
    );
  });

export async function createPullRequest(
  cwd: string,
  pushed: PushResult,
  { title, body }: { title: string; body: string },
  run: RunGh = runGh,
): Promise<PullRequestResult> {
  const ready =
    pushed.web?.startsWith('https://github.com/') &&
    (await run(['auth', 'status', '--hostname', 'github.com'], cwd).then(
      () => true,
      () => false,
    ));
  if (ready) {
    const target = ['--head', pushed.branch, '--base', pushed.base];
    const out = await run(['pr', 'create', ...target, '--title', title, '--body', body], cwd).catch(
      (error) => {
        // The branch may have one already. Then the push has updated it.
        if (!/already exists/i.test(String(error))) throw error;
        return String(error);
      },
    );
    const url = /https:\/\/\S+/.exec(out)?.[0];
    if (url) return { url, created: true };
  }
  if (!pushed.newPr) throw new ViberError('GIT_ERROR', 'The remote has no page for pull requests');
  return { url: pushed.newPr, created: false };
}
