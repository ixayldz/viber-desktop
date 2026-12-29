import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, type Page, test } from '@playwright/test';
import { checkPage } from '../apps/daemon/dist/browser-check.js';
import { type RunningDaemon, startDaemon } from '../apps/daemon/dist/index.js';
import type {
  AdapterSink,
  ProviderAdapter,
  SessionOptions,
} from '../packages/adapters/adapter-sdk/dist/index.js';
import { MockAdapter } from '../packages/adapters/mock/dist/index.js';
import { git } from '../packages/git/dist/index.js';

const ROOT_DIR = resolve(fileURLToPath(new URL('.', import.meta.url)), '..');
const WEB_DIST_DIR = join(ROOT_DIR, 'apps', 'web', 'dist');
const SCENARIOS_DIR = join(ROOT_DIR, 'fixtures', 'mock-scenarios');

const tempDirs: string[] = [];
let daemon: RunningDaemon | null = null;

test.afterEach(async () => {
  if (daemon) {
    await daemon.stop();
    daemon = null;
  }
  for (const dir of tempDirs.splice(0)) {
    // Windows lets go of a folder a moment after the last file. Only this version waits for it.
    await rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
});

const tools = (page: Page) => page.getByRole('button', { name: 'Araçlar', exact: true }).click();
async function details(page: Page, tab: string) {
  await page.getByLabel('Görev ayrıntıları').click();
  await page.getByRole('tab', { name: tab }).click();
}

test('opens locally, searches commands, changes theme and works on mobile', async ({ page }) => {
  const homeDir = mkdtempSync(join(tmpdir(), 'viber-desktop-launch-')),
    root = mkdtempSync(join(tmpdir(), 'viber-desktop-launch-root-'));
  tempDirs.push(homeDir, root);
  daemon = await startDaemon({
    homeDir,
    port: 0,
    webDistDir: WEB_DIST_DIR,
    scenariosDir: SCENARIOS_DIR,
  });
  await page.goto(daemon.launchUrl());
  await expect(page.getByTestId('add-project-button')).toBeVisible();
  expect(new URL(page.url()).hash).toBe('');
  await page.screenshot({ path: '.turbo/welcome.png' });
  await page.keyboard.press('Control+k');
  await page.getByPlaceholder('Komut veya konuşma ara').fill('Proje ekle');
  await page.keyboard.press('Enter');
  await page.getByTestId('project-path-input').fill(root);
  await page.getByTestId('project-name-input').fill('Viber Desktop');
  await page.getByTestId('project-submit-button').click();
  await expect(page.getByTestId('composer-input')).toBeVisible();
  await page.screenshot({ path: '.turbo/workspace.png' });
  writeFileSync(join(root, 'source.ts'), 'export const answer = 42');
  await page.getByTestId('composer-input').fill('@sour');
  await page.getByRole('button', { name: 'Önizle', exact: true }).click();
  await expect(page.getByText('export const answer = 42')).toBeVisible();
  await page.getByRole('button', { name: 'source.ts' }).click();
  await expect(page.getByTestId('composer-input')).toHaveValue('"source.ts" ');
  await page.getByTestId('composer-input').clear();
  await page.getByLabel('Temayı değiştir').click();
  await expect(page.locator('html')).toHaveClass(/light/);
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.getByTestId('add-project-button')).toBeHidden();
  await page.screenshot({ path: '.turbo/mobile.png' });
  await page.getByTestId('composer-input').fill('/pl');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(page.getByLabel('Plan', { exact: true })).toBeChecked();
  await page.getByLabel('Kenar menüsü').click();
  await page.getByRole('button', { name: 'Ayarlar', exact: true }).click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.keyboard.press('Escape');
  await page.getByTestId('composer-input').fill('test');
  await page.getByTestId('send-turn-button').click();
  await expect(page.getByTestId('item-agent-message')).toBeVisible();
  await details(page, 'Ayrıntılar');
  await page.getByRole('button', { name: 'Arşivle', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Arşivden çıkar' })).toBeVisible();
  await page.getByRole('button', { name: 'Arşivden çıkar' }).click();
  await expect(page.getByTestId('composer-input')).toBeVisible();
});
test('M1 AC-5: sends message, sees streaming response, and interrupts with Stop button', async ({
  page,
}) => {
  const homeDir = mkdtempSync(join(tmpdir(), 'viber-desktop-e2e-home-'));
  const repoDir = mkdtempSync(join(tmpdir(), 'viber-desktop-e2e-repo-'));
  tempDirs.push(homeDir, repoDir);

  daemon = await startDaemon({
    homeDir,
    port: 0,
    webDistDir: WEB_DIST_DIR,
    scenariosDir: SCENARIOS_DIR,
  });

  await page.goto(`${daemon.httpUrl}/#pair=${encodeURIComponent(daemon.localToken)}`);
  await expect(page.getByTestId('add-project-button')).toBeVisible();

  await page.getByTestId('add-project-button').click();
  await page.getByTestId('project-path-input').fill(repoDir);
  await page.getByTestId('project-name-input').fill('e2e-demo');
  await page.getByTestId('project-submit-button').click();

  const composer = page.getByTestId('composer-input');
  await composer.fill('#scenario:slow Uzun akış testi');
  await page.getByTestId('send-turn-button').click();

  const agentMsg = page.getByTestId('item-agent-message');
  await expect(agentMsg).toBeVisible({ timeout: 5000 });
  await expect(agentMsg).toContainText('Yavaş', { timeout: 5000 });

  const stopBtn = page.getByTestId('stop-turn-button');
  await expect(stopBtn).toBeVisible();
  await stopBtn.click();

  await expect(page.getByTestId('active-thread-status')).toContainText('Durduruldu', {
    timeout: 5000,
  });
});

for (const scenario of ['approval', 'pipeline']) {
  test(scenario + ' UI integration', async ({ page }) => {
    const homeDir = mkdtempSync(join(tmpdir(), 'viber-desktop-ui-'));
    const root = mkdtempSync(join(tmpdir(), 'viber-desktop-ui-repo-'));
    tempDirs.push(homeDir, root);
    if (scenario === 'pipeline') {
      await git(root, ['init', '-b', 'dev']);
      const out = join(root, 'out');
      mkdirSync(join(out, '_next', 'static'), { recursive: true });
      writeFileSync(
        join(out, 'index.html'),
        '<link rel="stylesheet" href="/style.css"><button>Start</button><script type="module" src="/_next/static/app.js?v=1"></script>',
      );
      writeFileSync(join(out, 'style.css'), 'button{color:green}');
      writeFileSync(
        join(out, '_next', 'static', 'app.js'),
        `import {finish} from './shared.mjs';const b=document.querySelector('button'); b.onclick=()=>b.textContent=b.textContent==='Start'?'Done':finish;`,
      );
      writeFileSync(join(out, '_next', 'static', 'shared.mjs'), "export const finish='Finished'");
      await git(root, ['add', 'out']);
      await git(root, [
        '-c',
        'user.name=Viber Desktop',
        '-c',
        'user.email=test@example.invalid',
        'commit',
        '--allow-empty',
        '-m',
        'init',
      ]);
    }
    daemon = await startDaemon({ homeDir, port: 0, webDistDir: WEB_DIST_DIR });
    await page.goto(daemon.httpUrl + '/#pair=' + encodeURIComponent(daemon.localToken));
    await page.getByTestId('add-project-button').click();
    await page.getByTestId('project-path-input').fill(root);
    await page.getByTestId('project-submit-button').click();
    await expect(page.getByTestId('composer-input')).toBeVisible();
    if (scenario === 'approval') {
      await page.getByTestId('composer-input').fill('#scenario:approval-branch test');
      await page.getByTestId('send-turn-button').click();
      await expect(page.getByRole('button', { name: 'Reddet' })).toBeVisible();
      await page.reload();
      await tools(page);
      await page.getByRole('button', { name: 'Pano' }).click();
      await page.getByRole('button', { name: 'Worktree dosyalarını karşılaştır' }).click();
      await expect(page.getByText(/Ortak değişen dosya 0/)).toBeVisible();
      await page.getByRole('button', { name: /Onaylar/ }).click();
      await page.getByRole('button', { name: 'Reddet' }).click();
      await expect(page.getByTestId('item-agent-message')).toContainText('reddedildi');
      return;
    }
    await tools(page);
    await page.getByRole('button', { name: /Pipeline/ }).click();
    await page.getByTestId('recommend').click();
    await expect(page.getByTestId('route-status')).toContainText('uygun oturum bulunamadı');
    await page.getByLabel('Çevrimdışı örnek').check();
    await page.getByLabel('Çevrimdışı tarayıcıda doğrula').check();
    await page.getByLabel('Çok dosyalı statik çıktı').check();
    await page.getByLabel('HTML dosyası').fill('out/index.html');
    await page.getByLabel(/Tıklanacak/).fill('Start');
    await page.getByLabel('Beklenen görünür metin').fill('Done');
    await page.getByRole('button', { name: /Kontrol adımı ekle/ }).click();
    await page
      .getByLabel(/Tıklanacak/)
      .last()
      .fill('Done');
    await page.getByLabel('Beklenen görünür metin').last().fill('Finished');
    await page.getByPlaceholder('Hedefini yaz').fill('örnek');
    await page.getByRole('button', { name: 'Plan oluştur' }).click();
    await page.getByRole('button', { name: 'Planı onayla' }).click({ timeout: 20000 });
    await expect(page.getByText('Son inceleme')).toBeVisible({ timeout: 30000 });
    await expect(page.getByTestId('browser-result')).toContainText('geçti');
    await expect(page.getByText('3 kaynak yüklendi')).toBeVisible();
    await page.getByRole('button', { name: 'Thread’i aç' }).click();
    await details(page, 'Değişiklikler');
    await expect(page.getByTestId('diff-file')).toContainText('hello.txt');
    await page.getByLabel('Fark kapsamı').selectOption('range');
    await expect(page.getByLabel('İlk kayıt').locator('option')).toHaveCount(2);
    await expect(page.getByText('Henüz değişiklik yok.')).toBeVisible();
    await page.getByLabel('Fark kapsamı').selectOption('uncommitted');
    await page.getByRole('button', { name: 'Commit oluştur' }).click();
    await page.getByLabel('Dal', { exact: true }).fill('viber-desktop/reviewed');
    await page.getByTestId('commit').click();
    await expect(page.getByText('Commit “viber-desktop/reviewed” dalında.')).toBeVisible();
  });
}

test('browser gate rejects script errors and missing text', async () => {
  const root = mkdtempSync(join(tmpdir(), 'viber-desktop-browser-'));
  tempDirs.push(root);
  const file = 'index.html';
  const signal = new AbortController().signal;
  const input = { file, visibleText: 'Ready' };
  writeFileSync(join(root, file), '<script>throw Error("failure")</script><p>Ready</p>');
  expect(await checkPage(root, input, signal)).toEqual({ passed: false, reason: 'page_error' });
  writeFileSync(join(root, file), '<p hidden>Ready</p>');
  expect(await checkPage(root, input, signal)).toEqual({ passed: false, reason: 'text' });
});

test('boots the actual React and Vite production build offline', async () => {
  const result = await checkPage(
    resolve(WEB_DIST_DIR, '..'),
    { mode: 'static', file: 'dist/index.html', visibleText: 'Daemon Bağlantısı' },
    new AbortController().signal,
  );
  expect(result).toMatchObject({ passed: true, reason: 'passed' });
  expect(result.assets).toBeGreaterThanOrEqual(2);
});
test('rejects a missing bundle even if the entry shows the expected text', async () => {
  const root = mkdtempSync(join(tmpdir(), 'viber-desktop-bundle-'));
  tempDirs.push(root);
  mkdirSync(join(root, 'dist'));
  const file = 'dist/index.html';
  writeFileSync(join(root, file), '<p>Ready</p><script src="/missing.js"></script>');
  const signal = new AbortController().signal;
  const check = { mode: 'static' as const, file, visibleText: 'Ready' };
  expect(await checkPage(root, check, signal)).toMatchObject({ passed: false, reason: 'asset' });
  writeFileSync(join(root, file), '<p>Ready</p><button>Continue</button>');
  expect(
    await checkPage(
      root,
      { ...check, next: [{ button: 'Continue', visibleText: 'Missing' }] },
      signal,
    ),
  ).toMatchObject({ passed: false, reason: 'text', step: 2 });
});

test('edits shared memory, compiles it and hands off a completed task', async ({ page }) => {
  const homeDir = mkdtempSync(join(tmpdir(), 'viber-desktop-memory-home-'));
  const root = mkdtempSync(join(tmpdir(), 'viber-desktop-memory-repo-'));
  tempDirs.push(homeDir, root);
  daemon = await startDaemon({
    homeDir,
    port: 0,
    webDistDir: WEB_DIST_DIR,
    scenariosDir: SCENARIOS_DIR,
  });
  await page.goto(daemon.httpUrl + '/#pair=' + encodeURIComponent(daemon.localToken));
  await page.getByTestId('add-project-button').click();
  await page.getByTestId('project-path-input').fill(root);
  await page.getByTestId('project-submit-button').click();
  await expect(page.getByTestId('composer-input')).toBeVisible();
  await tools(page);
  await page.getByRole('button', { name: 'Hafıza', exact: true }).click();
  await page.getByTestId('memory-input').fill('Use local test data.');
  await page.getByRole('button', { name: 'Kaydet', exact: true }).click();
  await page.getByTestId('memory-compile').click();
  await expect(page.getByText('Dosyalar güncellendi.')).toBeVisible();
  await page.getByTestId('new-thread-button').click();
  await page.getByTestId('composer-input').fill('#scenario:memory');
  await page.getByTestId('send-turn-button').click();
  await expect(page.getByTestId('item-agent-message')).toContainText('Proposed notes');
  await details(page, 'Ayrıntılar');
  await page.getByTestId('transfer-provider').selectOption('mock');
  await page.getByLabel('Devir özeti').fill('Continue from saved notes');
  await page.getByTestId('transfer-start').click();
  await expect(page.getByTestId('item-agent-message')).toContainText('Continue from saved notes');
  await page.getByRole('button', { name: 'Hafıza', exact: true }).click();
  await expect(page.getByTestId('memory-input')).toHaveValue('Use local test data.');
  await page.getByTestId('proposal-accept').first().click();
  await page.getByRole('button', { name: 'Bilgi notları', exact: true }).click();
  await expect(page.getByTestId('memory-input')).toHaveValue(/- fact: Local fixtures/);
  if (process.env.VIBER_DESKTOP_SHOTS)
    await page.screenshot({ path: join(process.env.VIBER_DESKTOP_SHOTS, 'memory.png') });
});

test('compares parallel worktrees, reviews the winner and edits a task plan', async ({ page }) => {
  test.setTimeout(120000);
  const homeDir = mkdtempSync(join(tmpdir(), 'viber-desktop-arena-home-'));
  const root = mkdtempSync(join(tmpdir(), 'viber-desktop-arena-project-'));
  tempDirs.push(homeDir, root);
  await git(root, ['init', '-b', 'dev']);
  await git(root, [
    '-c',
    'user.name=Viber Desktop',
    '-c',
    'user.email=test@example.invalid',
    'commit',
    '--allow-empty',
    '-m',
    'initial',
  ]);
  daemon = await startDaemon({
    homeDir,
    port: 0,
    webDistDir: WEB_DIST_DIR,
    scenariosDir: SCENARIOS_DIR,
  });
  await page.goto(daemon.httpUrl + '/#pair=' + encodeURIComponent(daemon.localToken));
  await page.getByTestId('add-project-button').click();
  await page.getByTestId('project-path-input').fill(root);
  await page.getByTestId('project-submit-button').click();
  await expect(page.getByTestId('composer-input')).toBeVisible();
  await tools(page);
  const arena = page.getByRole('button', { name: 'Arena', exact: true });
  await arena.click();
  await page.getByTestId('arena-goal').fill('#scenario:edit-and-command compare');
  await page.getByTestId('arena-start').click();
  await page.getByTestId('compare-diffs').click({ timeout: 45000 });
  await expect(page.getByTestId('arena-patch')).toHaveCount(2);
  await expect(page.getByTestId('arena-patch').first()).toContainText('hello.txt');
  await page.getByTestId('arena-pick').first().click({ timeout: 30000 });
  await expect(page.getByText('Kazanan', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: /^1 ·/ }).last().click();
  await details(page, 'Değişiklikler');
  await page.getByRole('button', { name: 'Satır yorumu ekle hello.txt:1' }).click();
  await page.getByLabel('Yorum', { exact: true }).fill('Test note');
  await page.getByRole('button', { name: 'Ekle', exact: true }).click();
  await expect(page.getByTestId('review-finding')).toBeChecked();
  // The note stands at its line and in the list, and goes away in both.
  const draft = page.getByTestId('line-draft');
  await expect(draft).toContainText('Test note');
  await draft.getByRole('button', { name: 'Kaldır' }).click();
  await expect(draft).toHaveCount(0);
  await expect(page.getByTestId('review-finding')).toHaveCount(0);
  await page.getByTestId('cross-review').click();
  await page.getByTestId('review-finding').check({ timeout: 30000 });
  await page.getByTestId('send-review').click();
  await expect(page.getByTestId('review-finding')).toHaveCount(0);
  await arena.click();
  await page.getByRole('button', { name: 'İşi böl' }).click();
  await page.getByTestId('arena-goal').fill('documentation');
  await page.getByTestId('arena-plan').click();
  await page.getByTestId('arena-load').click({ timeout: 30000 });
  await expect(page.getByTestId('arena-task').first()).toHaveValue(/README/);
  await page.getByTestId('arena-task').first().fill('Update quickstart #scenario:edit-and-command');
  await page.getByTestId('arena-start').click();
  await expect(page.getByText(/1 · Update quickstart/).last()).toBeVisible();
  await expect
    .poll(
      () =>
        daemon?.storage.listThreads().filter((t) => t.role === 'contender' && t.status === 'idle')
          .length,
      { timeout: 30000 },
    )
    .toBe(3);
  await page.getByTestId('merge-preview').click();
  await expect(page.getByText(/diff --git a\/hello.txt/).first()).toBeVisible();
  page.once('dialog', (d) => void d.accept());
  await page.getByRole('button', { name: 'Testsiz dal oluştur' }).click();
  await expect(page.getByText('Birleştirildi', { exact: true })).toBeVisible({ timeout: 30000 });
});

test('installs a project before the agent starts and recovers from a failed setup', async ({
  page,
}) => {
  const homeDir = mkdtempSync(join(tmpdir(), 'viber-desktop-setup-home-'));
  const root = mkdtempSync(join(tmpdir(), 'viber-desktop-setup-repo-'));
  tempDirs.push(homeDir, root);
  writeFileSync(join(root, '.gitignore'), '.env.local\n');
  writeFileSync(join(root, 'package-lock.json'), '{}');
  await git(root, ['init', '-b', 'dev']);
  await git(root, ['add', '-A']);
  const author = ['-c', 'user.name=Viber Desktop', '-c', 'user.email=test@example.invalid'];
  await git(root, [...author, 'commit', '-m', 'initial']);
  writeFileSync(join(root, '.env.local'), 'A=1');
  daemon = await startDaemon({
    homeDir,
    port: 0,
    webDistDir: WEB_DIST_DIR,
    scenariosDir: SCENARIOS_DIR,
  });
  await page.goto(daemon.launchUrl());
  await page.getByTestId('add-project-button').click();
  await page.getByTestId('project-path-input').fill(root);
  await page.getByTestId('project-submit-button').click();
  await expect(page.getByTestId('composer-input')).toBeVisible();

  await tools(page);
  await page.getByRole('button', { name: 'Kurulum', exact: true }).click();
  await expect(page.getByRole('button', { name: '+ npm ci' })).toBeVisible();
  await page.getByRole('button', { name: '+ .env.local' }).click();
  await page.getByTestId('setup-commands').fill('echo hazirlik\nexit 3');
  await page.screenshot({ path: '.turbo/setup.png' });
  await page.getByTestId('setup-save').click();
  await expect(page.getByText('Kaydedildi.')).toBeVisible();

  const prompts: string[] = [];
  page.on('dialog', (dialog) => {
    prompts.push(dialog.message());
    void dialog.accept();
  });
  await page.getByTestId('new-thread-button').click();
  await page.getByTestId('composer-input').fill('kurulumu dene');
  await page.getByLabel('Çalışma ayarları').click();
  await page.getByLabel('Çalışma yeri').selectOption('worktree');
  await page.getByTestId('send-turn-button').click();
  await expect(page.getByTestId('setup-banner')).toBeVisible();
  expect(prompts).toHaveLength(1);
  expect(prompts[0]).toContain('exit 3');
  expect(prompts[0]).toContain('.env.local');
  await expect(page.getByText('hazirlik').first()).toBeVisible();
  await expect(page.getByTestId('item-agent-message')).toHaveCount(0);
  await page.screenshot({ path: '.turbo/setup-failed.png' });
  await page.getByTestId('setup-skip').click();
  await expect(page.getByTestId('item-agent-message')).toContainText('kurulumu dene');
  await expect(page.getByTestId('setup-banner')).toBeHidden();
});

test('runs a team, applies the result to the project and opens a terminal', async ({ page }) => {
  const homeDir = mkdtempSync(join(tmpdir(), 'viber-desktop-team-home-'));
  const root = mkdtempSync(join(tmpdir(), 'viber-desktop-team-repo-'));
  tempDirs.push(homeDir, root);
  writeFileSync(join(root, 'README.md'), '# demo');
  daemon = await startDaemon({
    homeDir,
    port: 0,
    webDistDir: WEB_DIST_DIR,
    scenariosDir: SCENARIOS_DIR,
  });
  page.on('dialog', (dialog) => void dialog.accept());
  await page.goto(daemon.launchUrl());
  await page.getByTestId('add-project-button').click();
  await page.getByTestId('project-path-input').fill(root);
  await page.getByTestId('project-submit-button').click();
  // A plain folder first gets its repository.
  await expect(page.getByTestId('team-toggle')).toBeDisabled();
  await page.getByRole('button', { name: 'Git’i başlat' }).click();
  await page.getByTestId('team-toggle').click();
  await page.getByRole('button', { name: 'Worker ekle' }).click();
  await page.getByLabel('Worker 2', { exact: true }).selectOption('mock|mock-fast');
  await page.getByTestId('image-input').setInputFiles({
    name: 'dot.png',
    mimeType: 'image/png',
    buffer: Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
      'base64',
    ),
  });
  await expect(page.getByLabel('Görseli kaldır')).toBeVisible();
  await page.getByTestId('composer-input').fill('#scenario:team');
  await page.getByTestId('send-turn-button').click();
  // The copies of the workers are made one after the other.
  await expect(page.getByTestId('worker-card')).toHaveCount(2, { timeout: 20000 });
  await expect(page.getByTestId('item-user-message').locator('img')).toBeVisible();
  await expect(page.getByTestId('item-agent-message')).toContainText('birleştirildi', {
    timeout: 40000,
  });
  await expect(page.locator('.code .hl').first()).toHaveCSS('color', /rgb/);
  // A provider's own command is completed in the box, to be sent with its arguments.
  await page.getByTestId('composer-input').fill('/');
  await expect(page.getByRole('button', { name: '/greet' })).toBeVisible();
  if (process.env.VIBER_DESKTOP_SHOTS)
    await page.screenshot({ path: join(process.env.VIBER_DESKTOP_SHOTS, 'commands.png') });
  await page.getByTestId('composer-input').fill('/gr');
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('composer-input')).toHaveValue('/greet ');
  await page.getByTestId('composer-input').clear();
  await page.getByRole('button', { name: 'hello.txt', exact: true }).click();
  await expect(page.getByRole('dialog', { name: 'hello.txt' })).toContainText('Merhaba');
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await page.getByTestId('worker-card').first().getByRole('button').click();
  await page.getByRole('button', { name: /Orkestratöre dön/ }).click();

  await page.getByLabel('Görev ayrıntıları').click();
  await expect(page.getByTestId('diff-file')).toHaveCount(2);
  await page.getByTestId('apply-changes').click();
  await expect(page.getByText('2 dosya projeye aktarıldı.')).toBeVisible();
  expect(readFileSync(join(root, 'hello.txt'), 'utf8')).toContain('Merhaba');

  // A copy starts with the same conversation and the same files.
  await page.getByRole('tab', { name: 'Ayrıntılar' }).click();
  await page.getByRole('button', { name: 'Dallandır' }).click();
  await expect(page.getByRole('heading', { name: '#scenario:team (2)' })).toBeVisible();
  await expect(page.getByTestId('item-agent-message')).toContainText('birleştirildi');
  await page.getByRole('tab', { name: 'Değişiklikler' }).click();
  await expect(page.getByTestId('diff-file')).toHaveCount(2);

  await page.getByRole('tab', { name: 'Terminal' }).click();
  const terminal = page.getByTestId('terminal');
  await expect(terminal).toContainText(/>|\$/, { timeout: 20000 });
  await terminal.click();
  // Both PowerShell and a POSIX shell can work this out.
  await page.keyboard.type('echo viber-desktop-$((1+1))');
  await page.keyboard.press('Enter');
  await expect(terminal).toContainText('viber-desktop-2', { timeout: 15000 });
});

test('changes the model of a running conversation and manages shared tools', async ({ page }) => {
  const homeDir = mkdtempSync(join(tmpdir(), 'viber-desktop-tools-home-'));
  const root = mkdtempSync(join(tmpdir(), 'viber-desktop-tools-repo-'));
  tempDirs.push(homeDir, root);
  daemon = await startDaemon({
    homeDir,
    port: 0,
    webDistDir: WEB_DIST_DIR,
    scenariosDir: SCENARIOS_DIR,
  });
  page.on('dialog', (dialog) => void dialog.accept());
  await page.goto(daemon.launchUrl());
  await page.getByTestId('add-project-button').click();
  await page.getByTestId('project-path-input').fill(root);
  await page.getByTestId('project-submit-button').click();
  await page.getByTestId('composer-input').fill('merhaba');
  await page.getByTestId('send-turn-button').click();
  await expect(page.getByTestId('item-agent-message')).toBeVisible();
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
  const reply = page.getByTestId('item-agent-message');
  await reply.hover();
  await reply.getByLabel('Kopyala').last().click();
  await expect(reply.getByLabel('Kopyalandı')).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBeTruthy();
  await page.getByLabel('Model', { exact: true }).selectOption('mock|mock-reasoning');
  await page.getByLabel('Düşünme', { exact: true }).selectOption('high');
  await page.getByLabel('Onay düzeni').selectOption('auto_edits');
  await expect
    .poll(() => daemon?.storage.listThreads()[0])
    .toMatchObject({ model: 'mock-reasoning', reasoningEffort: 'high', policy: 'auto_edits' });

  await tools(page);
  await page.getByRole('button', { name: 'Zamanlanmış görevler' }).click();
  await page.getByLabel('Ad', { exact: true }).fill('Sabah kontrolü');
  await page.getByLabel('Ne yapılsın?').fill('merhaba');
  await page.getByLabel('Ne zaman').selectOption('weekdays');
  await page.getByLabel('Saat', { exact: true }).fill('08:30');
  await page.getByLabel('Nerede').selectOption({ label: 'merhaba' });
  await page.getByRole('button', { name: 'Zamanla', exact: true }).click();
  const planned = page.getByTestId('automation');
  await expect(planned).toContainText('Hafta içi her gün · 08:30');
  await expect(planned).toContainText('Sıradaki:');
  expect(daemon.storage.listAutomations()[0]).toMatchObject({
    schedule: '30 8 * * 1-5',
    kind: 'thread_wakeup',
  });
  if (process.env.VIBER_DESKTOP_SHOTS)
    await page.screenshot({ path: `${process.env.VIBER_DESKTOP_SHOTS}/automations.png` });
  await page.getByLabel('Şimdi çalıştır Sabah kontrolü').click();
  await page.getByRole('button', { name: 'Son çalışma' }).click();
  await expect(page.getByTestId('item-user-message')).toHaveCount(2);
  await page.getByRole('button', { name: 'Zamanlanmış görevler' }).click();
  await page.getByLabel('Kaldır Sabah kontrolü').click();
  await expect(planned).toHaveCount(0);

  await expect(page.getByRole('img', { name: 'Çalışıyor' })).toHaveCount(0);
  // An answer on the card becomes a rule, and the rule answers from then on.
  await page.getByRole('button', { name: 'Yeni görev' }).click();
  await page.getByTestId('composer-input').fill('#scenario:approval-branch bir');
  await page.getByTestId('send-turn-button').click();
  const card = page.getByTestId('approval-card');
  await expect(card.locator('.ask-rules')).toContainText('pnpm deploy');
  if (process.env.VIBER_DESKTOP_SHOTS)
    await page.screenshot({ path: `${process.env.VIBER_DESKTOP_SHOTS}/approval-project.png` });
  await card.getByRole('button', { name: 'Bu projede hep izin ver' }).click();
  await expect(page.getByTestId('item-agent-message')).toContainText('deploy tamamlandı');
  // The answered card leaves no hole behind.
  await expect
    .poll(() =>
      page.locator('.talk-row').evaluateAll((rows) => {
        const boxes = rows.map((r) => r.getBoundingClientRect()).sort((a, b) => a.top - b.top);
        return Math.max(...boxes.map((b, i) => (i ? b.top - (boxes[i - 1]?.bottom ?? 0) : 0)));
      }),
    )
    .toBeLessThan(2);
  await page.getByTestId('composer-input').fill('#scenario:approval-branch iki');
  await page.getByTestId('send-turn-button').click();
  await expect(page.getByTestId('item-agent-message')).toHaveCount(2);
  await expect(card).toHaveCount(0);

  await page.getByRole('button', { name: 'İzinler' }).click();
  const rules = page.getByTestId('permission-rule');
  await expect(rules).toHaveText(/İzin ver.*pnpm deploy.*Bu proje/);
  await page.getByLabel('Karar').selectOption('deny');
  await page.getByLabel('Komut', { exact: true }).fill('pnpm publish *');
  await page.getByRole('button', { name: 'Ekle', exact: true }).click();
  await expect(rules).toHaveCount(2);
  const attempt = page.getByLabel('Bir komutu dene');
  for (const [command, result] of [
    ['pnpm deploy && git status', 'Sorulmadan çalışır.'],
    ['pnpm deploy --prod', 'Sana sorulur.'],
    ['pnpm deploy && pnpm publish', 'Engellenir.'],
  ] as const) {
    await attempt.fill(command);
    await attempt.press('Enter');
    await expect(page.getByRole('status')).toContainText(result);
  }
  if (process.env.VIBER_DESKTOP_SHOTS)
    await page.screenshot({ path: `${process.env.VIBER_DESKTOP_SHOTS}/permissions.png` });
  await page.getByLabel('Kuralı sil: pnpm deploy').click();
  await expect(rules).toHaveCount(1);

  await page.getByRole('button', { name: 'MCP araçları' }).click();
  await page.getByLabel('Ad', { exact: true }).fill('files');
  await page.getByLabel('Komut veya adres').fill('node "C:/my tools/server.js" --stdio');
  await page.getByLabel(/Ortam değişkenleri/).fill('API_KEY=secret=value');
  await page.getByRole('button', { name: 'Ekle', exact: true }).click();
  await expect(page.getByText('node C:/my tools/server.js --stdio')).toBeVisible();
  await expect(page.getByText('secret=value')).toHaveCount(0);
  const saved = JSON.parse(readFileSync(join(homeDir, 'mcp.json'), 'utf8')).mcpServers.files;
  expect(saved).toMatchObject({
    args: ['C:/my tools/server.js', '--stdio'],
    env: { API_KEY: 'secret=value' },
  });
  await page.getByLabel('Açık files').uncheck();
  await expect
    .poll(() => JSON.parse(readFileSync(join(homeDir, 'mcp.json'), 'utf8')).mcpServers.files)
    .toMatchObject({ disabled: true, env: { API_KEY: 'secret=value' } });
  await page.getByLabel('Kaldır files').click();
  await expect(page.getByText('Henüz araç eklemedin.')).toBeVisible();
  // The built-in browser has a switch and no remove button.
  await expect(page.getByLabel(/^Kaldır/)).toHaveCount(0);
  await page.getByLabel('Açık Tarayıcı').uncheck();
  await expect
    .poll(() => JSON.parse(readFileSync(join(homeDir, 'mcp.json'), 'utf8')).mcpServers)
    .toEqual({ viber_desktop_browser: { disabled: true } });
  await page.getByLabel('Açık Tarayıcı').check();
  await expect(page.getByLabel('Açık Tarayıcı')).toBeChecked();
});

test('goes on with another model when the quota is used up', async ({ page }) => {
  const homeDir = mkdtempSync(join(tmpdir(), 'viber-desktop-quota-home-'));
  const root = mkdtempSync(join(tmpdir(), 'viber-desktop-quota-repo-'));
  tempDirs.push(homeDir, root);
  const answering = Object.assign(new MockAdapter({ scenariosDir: SCENARIOS_DIR }), {
    id: 'claude',
  }) as unknown as ProviderAdapter;
  const empty = Object.assign(new MockAdapter(), {
    id: 'codex',
    start: async (_: SessionOptions, sink: AdapterSink) => ({
      providerSessionId: 'x',
      updatePolicy: async () => {},
      interrupt: async () => {},
      dispose: async () => {},
      sendTurn: async () => {
        const error = 'PROVIDER_QUOTA_EXHAUSTED';
        sink.emit({ type: 'error', message: error, retryable: false });
        sink.emit({ type: 'turnCompleted', status: 'failed', error });
      },
    }),
  }) as unknown as ProviderAdapter;
  daemon = await startDaemon({
    homeDir,
    port: 0,
    webDistDir: WEB_DIST_DIR,
    adapters: [empty, answering],
  });
  page.on('dialog', (dialog) => void dialog.accept());
  // The folder has no Git. The message is sent before the page knows that.
  await page.routeWebSocket(/\/rpc/, (socket) => {
    const server = socket.connectToServer();
    socket.onMessage((message) => {
      setTimeout(() => server.send(message), String(message).includes('git.info') ? 1500 : 0);
    });
  });
  await page.goto(daemon.launchUrl());
  await page.getByTestId('add-project-button').click();
  await page.getByTestId('project-path-input').fill(root);
  await page.getByTestId('project-submit-button').click();
  await page.getByLabel('Model', { exact: true }).selectOption('codex|');
  await page.getByTestId('composer-input').fill('merhaba');
  await page.getByTestId('send-turn-button').click();
  await expect(page.locator('.notice.bad')).toContainText('Bu modelin kotası doldu');
  if (process.env.VIBER_DESKTOP_SHOTS)
    await page.screenshot({ path: `${process.env.VIBER_DESKTOP_SHOTS}/quota.png` });
  await page.getByRole('button', { name: 'Claude ile devam et' }).click();
  await expect(page.getByTestId('item-agent-message')).toContainText('merhaba');
  await expect(page.getByLabel('Model', { exact: true })).toHaveValue(/^claude\|/);
  expect(daemon.storage.listThreads()).toHaveLength(1);
});

test('runs the app of a task, shows it beside the conversation and stops it', async ({ page }) => {
  const homeDir = mkdtempSync(join(tmpdir(), 'viber-desktop-app-home-'));
  const root = mkdtempSync(join(tmpdir(), 'viber-desktop-app-repo-'));
  tempDirs.push(homeDir, root);
  const run = { dev: 'node server.cjs' };
  writeFileSync(join(root, 'package.json'), JSON.stringify({ scripts: run }));
  writeFileSync(
    join(root, 'server.cjs'),
    `const page = '<title>Shop</title><h1>Kahve</h1>';
const web = require('node:http').createServer((q, r) => r.setHeader('content-type', 'text/html').end(page));
web.listen(0, '127.0.0.1', () => console.log('Local: http://127.0.0.1:' + web.address().port + '/'));`,
  );
  await git(root, ['init', '-b', 'dev']);
  await git(root, ['add', '-A']);
  const author = ['-c', 'user.name=Viber Desktop', '-c', 'user.email=test@example.invalid'];
  await git(root, [...author, 'commit', '-m', 'initial']);
  daemon = await startDaemon({
    homeDir,
    port: 0,
    webDistDir: WEB_DIST_DIR,
    scenariosDir: SCENARIOS_DIR,
  });
  await page.goto(daemon.launchUrl());
  await page.getByTestId('add-project-button').click();
  await page.getByTestId('project-path-input').fill(root);
  await page.getByTestId('project-submit-button').click();
  await page.getByTestId('composer-input').fill('merhaba');
  await page.getByTestId('send-turn-button').click();
  await expect(page.getByTestId('item-agent-message')).toContainText('merhaba');

  await details(page, 'Önizleme');
  const command = page.getByLabel('Çalıştırma komutu');
  await expect(command).toHaveValue('npm run dev');
  await page.getByRole('button', { name: 'Çalıştır', exact: true }).click();
  // The first start of npm can take a while.
  await expect(page.frameLocator('iframe').getByRole('heading')).toHaveText('Kahve', {
    timeout: 20000,
  });
  if (process.env.VIBER_DESKTOP_SHOTS)
    await page.screenshot({ path: `${process.env.VIBER_DESKTOP_SHOTS}/app.png` });
  const address = await page.getByLabel('Adres').inputValue();
  await page.getByRole('button', { name: 'Durdur', exact: true }).click();
  await expect(page.getByText('Durduruldu')).toBeVisible();
  await expect(fetch(address)).rejects.toThrow();
  // A command that fails says so and shows its output.
  await command.fill('node missing.cjs');
  await command.press('Enter');
  await expect(page.getByText('Uygulama kapandı (kod 1)')).toBeVisible();
  await expect(page.locator('.preview-panel details pre')).toContainText('missing.cjs');

  // A failed turn can be sent again as it was. Terminal colors do not leak into the text.
  await page.getByTestId('image-input').setInputFiles({
    name: 'rapor.pdf',
    mimeType: 'application/pdf',
    buffer: Buffer.from('%PDF-1.4'),
  });
  await expect(page.getByLabel('Kaldır rapor.pdf')).toBeVisible();
  await page.getByTestId('composer-input').fill('#scenario:fail dene');
  await page.getByTestId('send-turn-button').click();
  await page.getByRole('button', { name: 'Yeniden dene' }).click();
  await expect(page.getByTestId('item-user-message')).toHaveCount(3);
  await expect(page.locator('.said .attached')).toHaveText(['rapor.pdf', 'rapor.pdf']);
  await expect(page.getByRole('button', { name: 'Yeniden dene' })).toHaveCount(1);
  await page
    .getByRole('button', { name: /pnpm test/ })
    .last()
    .click();
  await expect(page.locator('.talk pre').last()).toHaveText('✓ 3 passed\nDone');

  // An earlier message can be written anew in a copy that starts right before it.
  const second = page.getByTestId('item-user-message').nth(1);
  await second.hover();
  if (process.env.VIBER_DESKTOP_SHOTS)
    await page.screenshot({ path: `${process.env.VIBER_DESKTOP_SHOTS}/edit.png` });
  await second.getByLabel('Mesajı düzenle').click();
  await expect(page.getByTestId('item-user-message')).toHaveCount(1);
  await expect(page.getByTestId('composer-input')).toHaveValue('#scenario:fail dene');
  await expect(page.getByLabel('Kaldır rapor.pdf')).toBeVisible();
  // Unsent text waits while another task is open.
  await page.getByTestId('composer-input').fill('yarım kalan');
  await page.locator('.rail').getByText('merhaba', { exact: true }).click();
  await expect(page.getByTestId('item-user-message')).toHaveCount(3);
  await expect(page.getByTestId('composer-input')).toHaveValue('');
  await page.locator('.rail').getByText('merhaba (2)').click();
  await expect(page.getByTestId('composer-input')).toHaveValue('yarım kalan');
});

test('checks the work before it ends and keeps notes, comments, teams and settings', async ({
  page,
}) => {
  const homeDir = mkdtempSync(join(tmpdir(), 'viber-desktop-best-home-'));
  const root = mkdtempSync(join(tmpdir(), 'viber-desktop-best-repo-'));
  tempDirs.push(homeDir, root);
  const code = (body: string) => `export function total(sum) {\n  ${body}\n}\n`;
  writeFileSync(join(root, 'order.js'), code('return sum;'));
  const check = "if (!require('fs').readFileSync('order.js', 'utf8').includes('1.2')) throw 1";
  writeFileSync(join(root, 'check.cjs'), check);
  await git(root, ['init', '-b', 'dev']);
  await git(root, ['add', '-A']);
  const author = ['-c', 'user.name=Viber Desktop', '-c', 'user.email=test@example.invalid'];
  await git(root, [...author, 'commit', '-m', 'initial']);
  const texts: string[] = [];
  // Forgets the tax at first and corrects it when the check of the project fails.
  const scripted = (id: string) =>
    Object.assign(new MockAdapter(), {
      id,
      start: async (opts: SessionOptions, sink: AdapterSink) => ({
        providerSessionId: 'x',
        updatePolicy: async () => {},
        interrupt: async () => {},
        dispose: async () => {},
        sendTurn: async (input: { text: string }) => {
          texts.push(input.text);
          sink.emit({ type: 'providerSession', providerSessionId: 'x' });
          const body = input.text.includes('check.cjs') ? 'return sum * 1.2;' : 'return sum * 1;';
          writeFileSync(join(opts.cwd, 'order.js'), code(body));
          sink.emit({
            type: 'itemCompleted',
            itemId: `itm_${texts.length}`,
            body: { type: 'agent_message', text: `Deneme ${texts.length}` },
          });
          sink.emit({ type: 'turnCompleted', status: 'completed' });
        },
      }),
    }) as unknown as ProviderAdapter;
  daemon = await startDaemon({
    homeDir,
    port: 0,
    webDistDir: WEB_DIST_DIR,
    adapters: ['claude', 'codex', 'acp'].map(scripted),
  });
  page.on('dialog', (dialog) => void dialog.accept());
  await page.goto(daemon.launchUrl());
  await page.getByTestId('add-project-button').click();
  await page.getByTestId('project-path-input').fill(root);
  await page.getByTestId('project-submit-button').click();
  await expect(page.getByTestId('composer-input')).toBeVisible();

  // A note names the code it is about.
  await tools(page);
  await page.getByRole('button', { name: 'Hafıza', exact: true }).click();
  await page.getByTestId('memory-input').fill('- Tutara vergi eklenir [order.js#total @00000000]');
  await page.getByRole('button', { name: 'Kaydet', exact: true }).click();
  await expect(page.getByTestId('doubtful-notes')).toContainText('order.js#total');
  if (process.env.VIBER_DESKTOP_SHOTS)
    await page.screenshot({ path: join(process.env.VIBER_DESKTOP_SHOTS, 'notes.png') });
  await page.getByTestId('note-confirm').click();
  await expect(page.getByTestId('doubtful-notes')).toBeHidden();
  await expect(page.getByTestId('memory-input')).not.toHaveValue(/00000000/);

  await page.getByRole('button', { name: 'Kurulum', exact: true }).click();
  await page.getByTestId('setup-verify').fill('node check.cjs');
  await page.getByTestId('setup-save').click();
  await expect(page.getByText('Kaydedildi.')).toBeVisible();

  // Ready-made teams and automatic mode.
  await page.getByTestId('new-thread-button').click();
  await page.getByTestId('team-toggle').click();
  await page.getByRole('button', { name: 'Tam ekip' }).click();
  await expect(page.locator('.team-row')).toHaveCount(3);
  if (process.env.VIBER_DESKTOP_SHOTS)
    await page.screenshot({ path: join(process.env.VIBER_DESKTOP_SHOTS, 'presets.png') });
  await page.getByTestId('team-toggle').click();
  await page.getByLabel('Onay düzeni').selectOption('auto');
  await page.getByTestId('composer-input').fill('vergiyi ekle');
  await page.getByTestId('send-turn-button').click();
  await expect(page.getByText('Doğrulandı: node check.cjs')).toBeVisible({ timeout: 30000 });
  await expect(page.getByTestId('item-agent-message')).toHaveCount(2);
  expect(texts).toHaveLength(2);
  expect(texts[0]).toContain('Tutara vergi eklenir');
  if (process.env.VIBER_DESKTOP_SHOTS)
    await page.screenshot({ path: join(process.env.VIBER_DESKTOP_SHOTS, 'verified.png') });

  // One comment covers several lines and quotes them for the model.
  await details(page, 'Değişiklikler');
  const lines = page.getByTestId('diff-file').getByRole('button', { name: /order\.js:\d/ });
  await lines.nth(1).click();
  await lines.nth(2).click({ modifiers: ['Shift'] });
  await page.getByLabel('Yorum', { exact: true }).fill('Oranı sabit yap');
  await page.keyboard.press('Control+Enter');
  await expect(page.getByTestId('line-draft')).toContainText('Oranı sabit yap');
  if (process.env.VIBER_DESKTOP_SHOTS)
    await page.screenshot({ path: join(process.env.VIBER_DESKTOP_SHOTS, 'comments.png') });
  await page.getByTestId('send-review').click();
  await expect.poll(() => texts.length, { timeout: 20000 }).toBeGreaterThan(2);
  expect(texts[2]).toContain('+  return sum * 1.2;');
  expect(texts[2]).toContain('Oranı sabit yap');
  await expect(page.getByText('Doğrulandı: node check.cjs')).toHaveCount(2, { timeout: 30000 });

  // The order of the models for an empty quota is kept.
  await page.getByRole('button', { name: 'Ayarlar', exact: true }).click();
  const order = page.getByTestId('fallback-order');
  await order.getByLabel(/Codex/).check();
  await order.getByLabel(/Claude/).check();
  await order.getByRole('button', { name: /Claude/ }).click();
  await expect
    .poll(() =>
      Object.values(
        JSON.parse(readFileSync(join(homeDir, 'settings.json'), 'utf8')).projectFallback,
      ),
    )
    .toEqual([['claude', 'codex']]);
  const measure = page.getByTestId('pilot').getByRole('checkbox');
  await expect(measure).not.toBeChecked();
  await measure.check();
  expect(await page.evaluate(() => localStorage.getItem('viber-desktop.pilot.v1'))).toContain(
    '"samples":[]',
  );
  await measure.uncheck();
  expect(await page.evaluate(() => localStorage.getItem('viber-desktop.pilot.v1'))).toBeNull();
  if (process.env.VIBER_DESKTOP_SHOTS)
    await page.screenshot({ path: join(process.env.VIBER_DESKTOP_SHOTS, 'settings.png') });
});

test('has another model prove finished work and sends back what fails', async ({ page }) => {
  test.setTimeout(90000);
  const homeDir = mkdtempSync(join(tmpdir(), 'viber-desktop-proof-home-'));
  const root = mkdtempSync(join(tmpdir(), 'viber-desktop-proof-repo-'));
  tempDirs.push(homeDir, root);
  writeFileSync(join(root, 'README.md'), '# demo\n');
  await git(root, ['init', '-b', 'main']);
  await git(root, ['add', '.']);
  const id = ['-c', 'user.name=T', '-c', 'user.email=t@example.com'];
  await git(root, [...id, 'commit', '-m', 'init']);
  daemon = await startDaemon({
    homeDir,
    port: 0,
    webDistDir: WEB_DIST_DIR,
    scenariosDir: SCENARIOS_DIR,
  });
  page.on('dialog', (dialog) => void dialog.accept());
  await page.goto(daemon.launchUrl());
  await page.getByTestId('add-project-button').click();
  await page.getByTestId('project-path-input').fill(root);
  await page.getByTestId('project-submit-button').click();
  // The demo model works in the project folder unless it is told otherwise.
  await page.getByLabel('Çalışma ayarları').click();
  await page.getByLabel('Çalışma yeri').selectOption('worktree');
  await page.getByTestId('composer-input').fill('#scenario:edit-and-command');
  await page.getByTestId('send-turn-button').click();
  await expect(page.getByTestId('proof-bar')).toContainText('henüz kanıtlanmadı', {
    timeout: 20000,
  });
  // Two more pieces of work that no check is going to look at.
  const folder = daemon.storage.listThreads()[0]?.workspace.path ?? '';
  writeFileSync(
    join(folder, 'fiyat.js'),
    'export function toplam(a, b) {\n  return a + b;\n}\n\nexport function indirim(fiyat) {\n  return fiyat * 0.9;\n}\n',
  );
  await page.getByTestId('proof-start').click();
  const card = page.getByTestId('proof-card');
  await expect(card.locator('header')).toContainText(
    '1 karar bekliyor · 1 kanıtlandı · 1 açık · 1 sorun',
    {
      timeout: 40000,
    },
  );
  await expect(page.getByTestId('proof-bar')).toHaveCount(0);
  await expect(card).toContainText('1 satır (toplam 8)');
  await expect(card).toContainText('1 denemeye dayandı');
  // Two results side by side. Only the person knows which one is right.
  const value = card.getByTestId('proof-value');
  await expect(value).toContainText('Selam yok');
  await expect(value).toContainText('Merhaba Viber Desktop');
  // Every result opens to the command and to what it printed on both states of the files.
  await card.getByRole('button', { name: /hello.txt selam veriyor/ }).click();
  await expect(card.locator('.proof-runs')).toContainText('hello.txt yok');
  await expect(card.locator('.proof-runs')).toContainText('Merhaba Viber Desktop');
  await card.getByRole('button', { name: /Kullanıcının göreceği metin/ }).click();
  const shots = process.env.VIBER_DESKTOP_SHOTS;
  if (shots) {
    await page.setViewportSize({ width: 1280, height: 1300 });
    await page.screenshot({ path: join(shots, 'proof.png') });
    await page.getByLabel('Temayı değiştir').click();
    // Colours fade over.
    await page.waitForTimeout(600);
    await page.screenshot({ path: join(shots, 'proof-light.png') });
    await page.getByLabel('Temayı değiştir').click();
    await page.setViewportSize({ width: 390, height: 844 });
    await page.screenshot({ path: join(shots, 'proof-mobile.png') });
    await page.setViewportSize({ width: 1280, height: 720 });
  }
  // Without a model: each part is taken out, and the checks that passed run again.
  const questions: string[] = [];
  page.once('dialog', (dialog) => void questions.push(dialog.message()));
  await page.getByTestId('proof-teardown-start').click();
  const parts = page.getByTestId('proof-teardown');
  await expect(parts).toContainText('3 parçadan 1 tanesi sökülünce bir kontrol kaldı', {
    timeout: 40000,
  });
  expect(questions.join()).toContain('node viber-proof/hello.cjs Merhaba');
  await expect(page.getByTestId('proof-teardown-start')).toHaveText('Söküm testini yinele');
  await expect(card.locator('header')).toContainText('2 kanıtsız parça');
  await parts.getByRole('button', { name: /fiyat.js:5-7/ }).click();
  await expect(parts).toContainText('+   return fiyat * 0.9;');
  if (shots) {
    await page.setViewportSize({ width: 1280, height: 1500 });
    await page.screenshot({ path: join(shots, 'teardown.png') });
    await page.setViewportSize({ width: 390, height: 1100 });
    await parts.scrollIntoViewIfNeeded();
    await page.screenshot({ path: join(shots, 'teardown-mobile.png') });
    await page.setViewportSize({ width: 1280, height: 720 });
  }
  const old = value.getByRole('button', { name: /Eski sonucu koru/ });
  await value.getByRole('button', { name: /Yenisi doğru/ }).click();
  await expect(card.locator('header')).not.toContainText('karar bekliyor');
  await value.getByRole('button', { name: 'İkisi de yanlış' }).click();
  if (shots) await page.screenshot({ path: join(shots, 'karar-yaz.png') });
  await value.getByLabel('Doğru sonuç').fill('Merhaba dünya');
  await value.getByRole('button', { name: 'Doğrusu bu' }).click();
  const other = value.getByRole('button', { name: /İkisi de yanlış.*Merhaba dünya/ });
  await expect(other).toHaveAttribute('aria-pressed', 'true');
  await expect(card.locator('header')).toContainText('1 sonuç reddedildi');
  if (shots) await value.screenshot({ path: join(shots, 'karar-dogrusu.png') });
  await old.click();
  await expect(old).toHaveAttribute('aria-pressed', 'true');
  await expect(card.locator('header')).toContainText('1 sonuç reddedildi');
  await expect(page.getByTestId('proof-fix')).toContainText('(2)');
  if (shots) {
    await page.setViewportSize({ width: 1280, height: 1600 });
    await page.screenshot({ path: join(shots, 'karar.png') });
    await page.setViewportSize({ width: 390, height: 1000 });
    await value.scrollIntoViewIfNeeded();
    await page.screenshot({ path: join(shots, 'karar-mobile.png') });
    await page.setViewportSize({ width: 1280, height: 720 });
  }
  await card.getByRole('button', { name: 'Nasıl sınandığını gör' }).click();
  await expect(page.getByText(/Kanıt · kontrol/).first()).toBeVisible();
  if (shots) await page.screenshot({ path: join(shots, 'proof-tester.png') });
  await page.getByRole('button', { name: /Göreve dön/ }).click();
  // Without a decision the result does not belong to what is kept.
  await old.click();
  await expect(page.getByTestId('proof-keep')).toContainText('(2)');
  // What passed can stay in the project. It runs by itself, so the person is asked about it.
  const asked: string[] = [];
  page.once('dialog', (dialog) => void asked.push(dialog.message()));
  await page.getByTestId('proof-keep').click();
  await expect(page.getByTestId('proof-kept')).toBeVisible();
  await expect.poll(() => asked.join()).toContain('node viber-proof/hello.cjs Merhaba');
  if (shots) await page.screenshot({ path: join(shots, 'proof-kept.png') });
  // A refused result becomes a rule before the work goes back.
  await old.click();
  page.once('dialog', (dialog) => void asked.push(dialog.message()));
  await expect(page.getByTestId('proof-fix')).toContainText('(2)');
  await page.getByTestId('proof-fix').click();
  await expect.poll(() => asked.join()).toContain('node viber-proof/selam.cjs → Selam yok');
  await expect(page.getByTestId('item-user-message').last()).toContainText('Kanıtta kalan');
  await expect(page.getByTestId('item-user-message').last()).toContainText('Selam yok');
  await expect(card).toContainText('yeni mesaj gönderildi', { timeout: 20000 });
  await expect(page.getByTestId('proof-fix')).toHaveCount(0);
  await tools(page);
  await page.getByRole('button', { name: 'Kurulum', exact: true }).click();
  const kept = page.getByTestId('kept-proofs');
  await expect(kept).toContainText('hello.txt selam veriyor');
  await expect(kept).toContainText('→ Selam yok');
  if (shots) await page.screenshot({ path: join(shots, 'proof-setup.png') });
  const count = await kept.getByRole('listitem').count();
  await page.getByTestId('kept-proof-drop').first().click();
  await expect(kept.getByRole('listitem')).toHaveCount(count - 1);
});
