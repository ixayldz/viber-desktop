import { existsSync } from 'node:fs';
import { posix } from 'node:path';
import {
  type BrowserCheck,
  BrowserCheckSchema,
  type BrowserResult,
} from '@viber-desktop/contracts';
import { assetRequest, previewOrigin, readPreviewFile } from './preview-files.js';

export type { BrowserResult } from '@viber-desktop/contracts';

export async function checkPage(
  root: string,
  input: BrowserCheck,
  signal: AbortSignal,
): Promise<BrowserResult> {
  const check = BrowserCheckSchema.parse(input);
  const multi = check.mode === 'static';
  const body = await readPreviewFile(root, check.file, 2_000_000);
  if (typeof body === 'string') return { passed: false, reason: body };
  signal.throwIfAborted();
  const { chromium } = await import('playwright');
  signal.throwIfAborted();
  const browser = await chromium.launch({
    headless: true,
    chromiumSandbox: true,
    timeout: 12000,
    ...(process.env.VIBER_DESKTOP_BROWSER === 'chrome' ||
    (process.platform === 'win32' && !existsSync(chromium.executablePath()))
      ? { channel: process.env.VIBER_DESKTOP_BROWSER || 'msedge' }
      : {}),
  });
  const close = () => {
    void browser.close().catch(() => {});
  };
  const timeout = setTimeout(close, 15000 + (check.next?.length ?? 0) * 7000);
  signal.addEventListener('abort', close, { once: true });
  try {
    signal.throwIfAborted();
    const context = await browser.newContext({
      serviceWorkers: 'block',
      acceptDownloads: false,
      offline: true,
    });
    const url = previewOrigin + '/';
    const folder = posix.dirname(check.file);
    let served = false,
      assets = 0,
      requests = 0,
      total = 0;
    let failure: 'blocked' | 'asset' | undefined;
    const reserve = (size: number) => {
      total += size;
      return total <= 32_000_000;
    };
    const allowed = multi ? "'self'" : '';
    const headers = {
      'Content-Security-Policy': `default-src 'none'; script-src 'unsafe-inline' ${allowed}; style-src 'unsafe-inline' ${allowed}; img-src data: ${allowed}; font-src data: ${allowed}; base-uri 'none'; form-action 'none'; sandbox allow-scripts ${multi ? 'allow-same-origin' : ''}`,
      'X-Content-Type-Options': 'nosniff',
    };
    await context.route('**/*', async (route) => {
      const request = route.request();
      if (!served && request.url() === url && request.isNavigationRequest()) {
        served = true;
        return route.fulfill({ contentType: 'text/html; charset=utf-8', body, headers });
      }
      const resource =
        multi &&
        request.method() === 'GET' &&
        !request.isNavigationRequest() &&
        assetRequest(request.url());
      if (!resource || ++requests > 128 || failure) {
        failure ??= 'blocked';
        return route.abort();
      }
      const data = await readPreviewFile(root, folder + '/' + resource.path, 8_000_000, reserve);
      if (typeof data === 'string') {
        failure ??= data === 'missing' ? 'asset' : 'blocked';
        return route.abort();
      }
      assets++;
      return route.fulfill({
        body: data,
        contentType: resource.contentType,
        headers: { 'X-Content-Type-Options': 'nosniff' },
      });
    });
    const page = await context.newPage();
    page.setDefaultTimeout(3500);
    let errors = false;
    page.on('pageerror', () => {
      errors = true;
    });
    page.on('console', (m) => {
      if (m.type() === 'error') errors = true;
    });
    await page.goto(url, { waitUntil: 'load', timeout: 8000 });
    const steps = [check, ...(check.next ?? [])];
    for (const [index, step] of steps.entries()) {
      const result = (reason: BrowserResult['reason']): BrowserResult => ({
        passed: reason === 'passed',
        reason,
        ...(steps.length > 1 ? { step: index + 1 } : {}),
        ...(multi ? { assets } : {}),
      });
      const problem = () => failure ?? (errors || page.url() !== url ? 'page_error' : undefined);
      if (problem()) return result(problem() ?? 'page_error');
      try {
        if (step.button) await page.getByRole('button', { name: step.button, exact: true }).click();
      } catch {
        return result(problem() ?? 'button');
      }
      try {
        await page.getByText(step.visibleText, { exact: true }).waitFor({ state: 'visible' });
      } catch {
        return result(problem() ?? 'text');
      }
      if (problem() || index === steps.length - 1) return result(problem() ?? 'passed');
    }
    throw Error('No browser steps');
  } finally {
    clearTimeout(timeout);
    signal.removeEventListener('abort', close);
    await browser.close();
  }
}
