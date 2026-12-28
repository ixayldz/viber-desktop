import { AntigravityAdapter } from '../packages/adapters/acp/dist/index.js';
import { ClaudeAdapter } from '../packages/adapters/claude/dist/index.js';
import { CodexAdapter } from '../packages/adapters/codex/dist/index.js';

if (process.env.VIBER_DESKTOP_LIVE !== '1') {
  console.log('Skipped. Set VIBER_DESKTOP_LIVE=1 to check local provider sessions.');
} else {
  for (const adapter of [new CodexAdapter(), new ClaudeAdapter(), new AntigravityAdapter()]) {
    adapter.register();
    const { installed, authenticated } = await adapter.detect();
    const models = authenticated ? (await adapter.listModels()).length : undefined;
    const quota = authenticated && adapter.capacity ? await adapter.capacity() : undefined;
    console.log(adapter.id, { installed, authenticated, models, quota });
    if (!installed || authenticated === false || models === 0) process.exitCode = 1;
  }
}
