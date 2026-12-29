// The built web app in Edge, with TEST AGENTS in place of the real ones. Run `pnpm build` first.
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { type AddressInfo, createServer } from 'node:net';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { type Browser, chromium, type Page } from 'playwright-core';
import { createApp } from '../../server/src/http.ts';
import { world } from '../../server/test/setup.ts';

const shots = fileURLToPath(new URL('../../../.probe/shots/', import.meta.url));
const freePort = () => new Promise<number>((done) => {
  const probe = createServer().listen(0, '127.0.0.1', () => {
    const { port } = probe.address() as AddressInfo;
    probe.close(() => done(port));
  });
});
let w: Awaited<ReturnType<typeof world>>;
let app: Awaited<ReturnType<typeof createApp>>;
let browser: Browser;
let page: Page;
let base = '';
const errors: string[] = [];
before(async () => {
  mkdirSync(shots, { recursive: true });
  w = await world();
  w.agents.setQuota('codex', [{ name: 'five_hour', minutes: 300, usedPercent: 74, resetsAt: new Date(Date.now() + 5_000_000).toISOString() }], false);
  const port = await freePort();
  base = `http://127.0.0.1:${port}`;
  app = await createApp(w, { key: 'test-key', hosts: [`127.0.0.1:${port}`], origins: [base], webRoot: fileURLToPath(new URL('../dist', import.meta.url)) });
  await app.listen({ port, host: '127.0.0.1' });
  browser = await chromium.launch({ channel: 'msedge' });
  page = await browser.newPage({ viewport: { width: 1360, height: 860 }, colorScheme: 'light' });
  page.setDefaultTimeout(8000);
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('dialog', (dialog) => void dialog.accept());
});
after(async () => {
  await browser?.close();
  await app.close();
  await w.close();
});
const shot = (name: string) => page.screenshot({ path: `${shots}${name}.png`, fullPage: true });

test('Without the link nothing is shown', async () => {
  await page.goto(base);
  await page.getByText('ยังไม่ได้รับอนุญาต').waitFor();
});
test('A run from the prompt to the answer', async () => {
  await page.goto(`${base}/auth?key=test-key`);
  assert.ok(!page.url().includes('key'));
  await shot('projects');
  await page.getByRole('main').getByRole('link').first().click();
  await page.getByLabel('ให้ agent ทำอะไร').fill('do it');
  await shot('project');
  await page.keyboard.press('Control+Enter');
  await page.getByRole('heading', { name: 'คำตอบ' }).waitFor();
  await page.getByText('จบแล้ว').waitFor();
  await page.getByText('README.md').click();
  await page.getByText('DB_PASSWORD=[secret]').waitFor();
  await shot('run');
});
test('Cancel, and use the prompt again', async () => {
  await page.goto(`${base}/projects/${w.project.id}`);
  await page.getByLabel('ให้ agent ทำอะไร').fill('hang');
  await page.getByRole('button', { name: 'เริ่มรัน' }).click();
  await page.getByText(/^child \d+/).waitFor();
  await page.getByRole('button', { name: 'ยกเลิก' }).click();
  await page.getByRole('button', { name: 'ใช้ prompt นี้อีกครั้ง' }).click();
  assert.equal(await page.getByLabel('ให้ agent ทำอะไร').inputValue(), 'hang');
});
test('Agents can be paused, settings are kept, a wrong folder is explained', async () => {
  await page.keyboard.press('Alt+3');
  await page.getByRole('button', { name: 'พักไว้' }).first().click();
  await page.getByRole('main').getByText('พักไว้').first().waitFor();
  await page.getByRole('button', { name: 'ใช้งานต่อ' }).click();
  await page.getByRole('button', { name: 'ใช้งานต่อ' }).waitFor({ state: 'detached' });
  await shot('agents');
  await page.keyboard.press('Alt+4');
  await page.getByLabel(/รันพร้อมกัน/).fill('2');
  await page.getByRole('button', { name: 'บันทึก' }).click();
  await page.getByText('บันทึกแล้ว').waitFor();
  await page.keyboard.press('Alt+1');
  await page.getByRole('button', { name: 'เพิ่มโปรเจกต์' }).click();
  await page.getByLabel(/โฟลเดอร์ของ/).fill('D:\\no\\such\\folder');
  await page.getByRole('button', { name: 'เพิ่มโปรเจกต์' }).click();
  await page.getByText('ไม่พบโฟลเดอร์นี้').waitFor();
});
test('Dark, small sidebar and a phone', async () => {
  await page.getByRole('button', { name: 'สลับธีม' }).click();
  await page.goto(`${base}/projects/${w.project.id}`);
  await page.getByText('ประวัติการรัน').waitFor();
  await page.keyboard.press('Control+b');
  await shot('project-dark');
  await page.setViewportSize({ width: 390, height: 800 });
  await shot('project-phone');
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'the page scrolls sideways');
});
test('No error in the page', () => assert.deepEqual(errors, []));
