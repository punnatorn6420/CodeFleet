// The built web app in Edge, with TEST AGENTS in place of the real ones. Run `pnpm build` first.
import type { Settings } from '@adm/shared';
import { mkdirSync } from 'node:fs';
import { type AddressInfo, createServer } from 'node:net';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import { createApp } from '../../server/src/http.ts';
import { world } from '../../server/test/setup.ts';

const shots = fileURLToPath(new URL('../../../.probe/shots/', import.meta.url));
const freePort = () => new Promise<number>((done) => {
  const probe = createServer().listen(0, '127.0.0.1', () => {
    const { port } = probe.address() as AddressInfo;
    probe.close(() => done(port));
  });
});
export async function openApp(settings?: Settings) {
  mkdirSync(shots, { recursive: true });
  const w = await world(settings);
  const port = await freePort();
  const base = `http://127.0.0.1:${port}`;
  const app = await createApp(w, { key: 'test-key', hosts: [`127.0.0.1:${port}`], origins: [base], webRoot: fileURLToPath(new URL('../dist', import.meta.url)) });
  await app.listen({ port, host: '127.0.0.1' });
  const browser = await chromium.launch({ channel: 'msedge' });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, colorScheme: 'light' });
  page.setDefaultTimeout(10_000);
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('dialog', (dialog) => void dialog.accept());
  return {
    w, base, page, errors,
    shot: (name: string) => page.screenshot({ path: `${shots}${name}.png`, fullPage: true }),
    fits: () => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
    close: async () => {
      await browser.close();
      await app.close();
      await w.close();
    },
  };
}
