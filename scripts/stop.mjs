import { access, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { resolveDumenPaths } from '../apps/daemon/dist/paths.js';

const { runDir, lockPath } = resolveDumenPaths();
const lock = await readFile(lockPath, 'utf8').catch(() => null);
if (lock) {
  const { pid, startedAt } = JSON.parse(lock);
  if (!Number.isSafeInteger(pid) || !Number.isSafeInteger(startedAt))
    throw Error('Invalid daemon metadata');
  const request = join(runDir, 'stop-' + pid + '-' + startedAt);
  await writeFile(request, 'stop', { flag: 'wx' }).catch((e) => {
    if (e.code !== 'EEXIST') throw e;
  });
  for (let n = 0; n < 60; n++) {
    await wait(250);
    if (
      !(await access(lockPath).then(
        () => true,
        () => false,
      ))
    )
      break;
  }
  if ((await readFile(lockPath, 'utf8').catch(() => null)) === lock)
    throw Error('Use Ctrl+C in the original window if started with pnpm start.');
}
