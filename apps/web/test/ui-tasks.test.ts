import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { after, afterEach, before, test } from 'node:test';
import { openApp } from './setup.ts';

let a: Awaited<ReturnType<typeof openApp>>;
before(async () => {
  a = await openApp({ maxConcurrent: 2, timeoutMinutes: 1 });
  await a.page.goto(`${a.base}/auth?key=test-key`);
});
after(() => a.close());
afterEach(async (context) => void (!('passed' in context && context.passed) && (await a.shot(`failed-${context.name.slice(0, 20).replace(/\W+/g, '-')}`))));
const button = (name: string | RegExp) => a.page.getByRole('button', { name, exact: typeof name === 'string' });
const state = (name: string) => a.page.getByRole('main').locator('header').getByText(name, { exact: true }).waitFor();
/** Opens the page of a task that was made and worked on without the browser. */
const visit = (id: string) => a.page.goto(`${a.base}/tasks/${id}`);

test('A first task: written, done, looked at, sent back and approved', async () => {
  const { page, shot, w } = a;
  await page.goto(`${a.base}/projects/${w.project.id}`);
  await button('สร้างงานแรก').click();
  await page.getByLabel('ชื่องาน').fill('Greet the reader');
  await page.getByLabel(/^รายละเอียด/).fill('Say hello in the README and keep a list of greetings.\n\n@write README.md # Test\\n\\nHello, reader.\\n\n@write src/greetings.js export const greetings = ["hello"];');
  await page.getByLabel(/^ถือว่าเสร็จเมื่อ/).fill('The README greets the reader.');
  await page.getByLabel(/^ไฟล์ที่คาดว่าจะแก้/).fill('README.md');
  await shot('task-new');
  await button('สร้างและเริ่มเลย').click();
  await state('รอตรวจ');
  await page.getByText('Hello, reader.').first().waitFor();
  await page.getByText('นอกรายการ').waitFor();
  await shot('task-review');

  // The number of a line leads to a request.
  await page.getByRole('region', { name: 'src/greetings.js' }).locator('td[data-line="1"]:visible').first().click();
  const note = page.getByLabel('ต้องแก้อะไร');
  assert.match(await note.inputValue(), /^- src\/greetings\.js:1 /);
  await button('ดูข้อความที่จะส่งให้ agent').click();
  await page.getByText('## What to do now').waitFor();
  await page.getByRole('dialog').getByRole('button', { name: 'ปิด' }).click();
  await note.fill('@write src/greetings.js export const greetings = ["hello", "hi"];');
  await page.keyboard.press('Control+Enter');
  await page.getByRole('region', { name: 'src/greetings.js' }).getByText('["hello", "hi"]').first().waitFor();
  await button('อนุมัติ').click();
  await state('เสร็จแล้ว');
  await page.getByText(/อนุมัติแล้ว อยู่บน/).waitFor();
  assert.equal(w.repo.git('show', 'agents/integration:src/greetings.js'), 'export const greetings = ["hello", "hi"];');
  await page.getByRole('link', { name: w.project.name }).click();
  await page.getByText('git merge agents/integration').waitFor();
});
test('Stopped by its limit: the other agent is offered and goes on', async () => {
  const { page, shot, w } = a;
  const id = w.task('@write half.txt one\n@limit', { title: 'Two halves' });
  await visit(id);
  await button('เริ่มงาน').click();
  await state('ติดอยู่');
  await page.getByText(/โควตาของ Claude Code หมดระหว่างทำงาน/).first().waitFor();
  assert.ok(await page.getByRole('radio', { name: /Codex/ }).isChecked());
  await page.getByLabel(/บอกว่าให้ทำอะไรต่อ/).fill('@write rest.txt two');
  await shot('task-blocked');
  await button('ให้ทำต่อ').click();
  await state('รอตรวจ');
  await page.getByRole('region', { name: 'rest.txt' }).waitFor();
  w.agents.setQuota('claude', [], false);
});
test('A check that fails is shown, repaired and passed', async () => {
  const { page, shot, w } = a;
  await w.settings({ checkCommand: 'node -e "const ok = require(\'fs\').existsSync(\'fixed.txt\'); console.log(ok ? \'2 passing\' : \'1 failing: fixed.txt is missing\'); process.exit(ok ? 0 : 1)"', autoCheck: true });
  const id = w.task('@write broken.txt x', { title: 'Needs a second round' });
  await visit(id);
  await button('เริ่มงาน').click();
  await page.getByText('ไม่ผ่านการตรวจ').waitFor();
  await page.getByText('1 failing: fixed.txt is missing').waitFor();
  await shot('task-check-failed');
  await button('ให้ agent แก้ตามผลการตรวจ').click();
  assert.match(await page.getByLabel('ต้องแก้อะไร').inputValue(), /การตรวจไม่ผ่าน/);
  await page.getByLabel('ต้องแก้อะไร').fill('@write fixed.txt x');
  await button('ส่งให้แก้').click();
  await page.getByText(/^ผ่านการตรวจ/).waitFor();
  await button('อนุมัติ').click();
  await state('เสร็จแล้ว');
  await w.settings({ checkCommand: '', autoCheck: false });
});
test('Overtaken work, conflicts and files changed by hand', async () => {
  const { page, shot, w } = a;
  const [one, other] = [w.task('@write shared.txt one\\ntwo changed\\nthree', { title: 'Change the second line' }), w.task('@write shared.txt one\\ntwo is other\\nthree', { title: 'Change it differently' })];
  await Promise.all([w.done(one), w.done(other)]);
  await visit(other);
  await page.getByText(/แก้ไฟล์เดียวกัน/).waitFor();
  await w.approve(one);
  await page.getByText(/มีงานอื่นได้รับอนุมัติไป/).waitFor();
  assert.ok(await button('อนุมัติ').isDisabled());
  await shot('task-conflict');
  await button('ให้ agent รวมและแก้ไฟล์ที่ชนกัน').click();
  // The test agent does what the task says, which leaves no marks.
  await page.getByText(/มีงานอื่นได้รับอนุมัติไป/).waitFor({ state: 'detached' });
  await state('รอตรวจ');
  writeFileSync(join(w.tasks.get(other).worktree!, 'by-hand.txt'), 'x');
  await page.evaluate(() => dispatchEvent(new Event('focus')));
  await page.getByText(/ยังไม่บันทึก 1 ไฟล์/).waitFor();
  await shot('task-unsaved');
  await button('รวมเข้างาน').click();
  await page.getByRole('region', { name: 'by-hand.txt' }).waitFor();
});
test('No error in the page', () => assert.deepEqual(a.errors, []));
