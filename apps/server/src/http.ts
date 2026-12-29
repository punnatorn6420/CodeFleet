import { agentInput, approveInput, modelInput, newProjectInput, newRunInput, newTaskInput, projectInput, PROVIDERS, type Run, type Settings, settingsInput, startInput, taskInput } from '@adm/shared';
import fastifyStatic from '@fastify/static';
import fastify, { type FastifyReply, type FastifyRequest } from 'fastify';
import { createHash, timingSafeEqual } from 'node:crypto';
import { existsSync } from 'node:fs';
import { z } from 'zod';
import type { Agents } from './agents/service.ts';
import type { Keeper } from './db.ts';
import { Problem } from './problem.ts';
import type { Projects } from './projects.ts';
import { redact } from './redact.ts';
import type { Runs } from './runs.ts';
import type { Tasks } from './tasks.ts';

const COOKIE = 'adm_session';
const digest = (text: string) => createHash('sha256').update(text).digest();
const same = (one: string, other: string) => timingSafeEqual(digest(one), digest(other));

export const DEFAULTS: Settings = { maxConcurrent: 1, timeoutMinutes: 15 };
export const readSettings = (keep: Keeper): Settings => ({ ...DEFAULTS, ...keep.get<Partial<Settings>>('settings', {}) });

export interface Options {
  key: string;
  /** Hosts (with port) that a request may name. */
  hosts: string[];
  /** Origins that may change something. */
  origins: string[];
  webRoot?: string;
}
export async function createApp({ projects, runs, tasks, agents, keep }: { projects: Projects; runs: Runs; tasks: Tasks; agents: Agents; keep: Keeper }, { key, hosts, origins, webRoot }: Options) {
  const app = fastify({ bodyLimit: 300_000, forceCloseConnections: true });
  const signedIn = (request: FastifyRequest) => {
    const cookie = request.headers.cookie?.split(/;\s*/).find((part) => part.startsWith(`${COOKIE}=`));
    return Boolean(cookie && same(cookie.slice(COOKIE.length + 1), key));
  };

  app.addHook('onRequest', async (request, reply) => {
    reply.headers({
      'content-security-policy': "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
      'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer', 'cross-origin-resource-policy': 'same-origin',
    });
    // Another website may point its own name at this computer: only our own names are answered.
    if (!hosts.includes(request.headers.host ?? '')) throw new Problem(403, 'Host not allowed');
    if (!request.url.startsWith('/api/')) return;
    const { origin } = request.headers;
    if ((origin || request.method !== 'GET') && !origins.includes(origin ?? '')) throw new Problem(403, 'Origin not allowed');
    if (!signedIn(request)) throw new Problem(401, 'เปิดแอปด้วยลิงก์ที่แสดงใน terminal');
  });
  app.setErrorHandler((error: Error & { statusCode?: number }, _request, reply) => {
    if (error instanceof Problem) return reply.code(error.status).send({ message: error.message });
    if (error instanceof z.ZodError) return reply.code(400).send({ message: `ข้อมูลไม่ถูกต้อง: ${error.issues.map((issue) => issue.path.join('.') || issue.message).join(', ')}` });
    if (error.statusCode && error.statusCode < 500) return reply.code(error.statusCode).send({ message: error.message });
    console.error(redact(error.stack ?? error.message));
    return reply.code(500).send({ message: 'เกิดข้อผิดพลาดในแอป ดูรายละเอียดใน terminal' });
  });

  /** The link of the terminal: exchanges the key for a cookie, and leaves the key out of the address. */
  app.get('/auth', async (request, reply) => {
    const { key: given } = z.object({ key: z.string().max(200) }).parse(request.query);
    if (!same(given, key)) throw new Problem(401, 'ลิงก์นี้ใช้ไม่ได้ ใช้ลิงก์ล่าสุดใน terminal');
    return reply.header('set-cookie', `${COOKIE}=${key}; HttpOnly; SameSite=Strict; Path=/; Max-Age=31536000`).redirect('/');
  });

  const id = (request: FastifyRequest) => z.object({ id: z.string().max(60) }).parse(request.params).id;
  const provider = (request: FastifyRequest) => z.object({ provider: z.enum(PROVIDERS) }).parse(request.params).provider;

  app.get('/api/projects', () => projects.list());
  app.post('/api/projects', async (request, reply) => reply.code(201).send(await projects.add(newProjectInput.parse(request.body))));
  app.get('/api/projects/:id', (request) => projects.detail(projects.get(id(request))));
  app.put('/api/projects/:id', async (request) => projects.detail(await projects.edit(id(request), projectInput.parse(request.body))));
  app.get('/api/projects/:id/tasks', async (request) => tasks.list(id(request)));
  app.delete('/api/projects/:id', async (request, reply) => (projects.remove(id(request)), reply.code(204).send()));

  app.get('/api/runs', async (request) => runs.list(z.object({ projectId: z.string().max(60).optional() }).parse(request.query).projectId));
  app.post('/api/runs', async (request, reply) => reply.code(201).send(runs.ask(newRunInput.parse(request.body))));
  app.get('/api/runs/:id', async (request) => runs.get(id(request)));
  app.post('/api/runs/:id/cancel', (request) => runs.cancel(id(request)));

  /** Tasks of every project that wait for the user. */
  app.get('/api/tasks', async () => tasks.waiting());
  app.post('/api/tasks', async (request, reply) => reply.code(201).send(tasks.create(newTaskInput.parse(request.body))));
  app.get('/api/tasks/:id', (request) => tasks.view(id(request)));
  app.put('/api/tasks/:id', async (request) => tasks.edit(id(request), taskInput.parse(request.body)));
  app.get('/api/tasks/:id/diff', (request) => tasks.diff(id(request)));
  app.post('/api/tasks/:id/brief', async (request) => {
    const { provider: of, note } = startInput.pick({ provider: true, note: true }).parse(request.body);
    return { text: await tasks.brief(id(request), of, note) };
  });
  app.post('/api/tasks/:id/start', async (request, reply) => reply.code(201).send(await tasks.start(id(request), startInput.parse(request.body))));
  app.post('/api/tasks/:id/check', async (request, reply) => reply.code(201).send(await tasks.check(id(request))));
  app.post('/api/tasks/:id/approve', async (request) => (await tasks.approve(id(request), approveInput.parse(request.body)), tasks.view(id(request))));
  for (const deed of ['save', 'discard', 'update', 'review', 'abandon', 'reopen'] as const) app.post(`/api/tasks/:id/${deed}`, async (request) => (await tasks[deed](id(request)), tasks.view(id(request))));

  app.get('/api/agents', async () => agents.list());
  app.post('/api/agents/:provider/check', async (request) => {
    await agents.refresh(provider(request));
    runs.pump();
    return agents.view(provider(request));
  });
  app.patch('/api/agents/:provider', async (request) => {
    agents.setPaused(provider(request), agentInput.parse(request.body).paused);
    runs.pump();
    return agents.view(provider(request));
  });
  app.put('/api/models', async (request) => {
    const { provider: of, model, enabled } = modelInput.parse(request.body);
    agents.setModel(of, model, enabled);
    return agents.view(of);
  });
  app.get('/api/settings', async () => readSettings(keep));
  app.put('/api/settings', async (request) => {
    keep.set('settings', settingsInput.parse(request.body));
    runs.pump();
    return readSettings(keep);
  });

  // Live updates. `follow` gives the way to send, and is called back when the reader leaves.
  function stream(request: FastifyRequest, reply: FastifyReply, follow: (send: (name: string, data: unknown, seq?: number) => void) => () => void) {
    reply.hijack();
    for (const [name, value] of Object.entries(reply.getHeaders())) if (value !== undefined) reply.raw.setHeader(name, value as string);
    reply.raw.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store' });
    reply.raw.write(':ok\n\n');
    const leave = follow((name, data, seq) => reply.raw.write(`${seq === undefined ? '' : `id: ${seq}\n`}event: ${name}\ndata: ${JSON.stringify(data)}\n\n`));
    const beat = setInterval(() => reply.raw.write(':\n\n'), 25_000);
    request.raw.on('close', () => (clearInterval(beat), leave()));
  }
  app.get('/api/stream', async (request, reply) => {
    stream(request, reply, (send) => {
      const onRun = (run: Run) => send('run', { ...run, prompt: run.prompt.slice(0, 300), result: run.result && run.result.slice(0, 300) });
      const onTask = (task: unknown) => send('task', task);
      runs.bus.on('run', onRun);
      tasks.bus.on('task', onTask);
      return () => (runs.bus.off('run', onRun), tasks.bus.off('task', onTask));
    });
  });
  app.get('/api/runs/:id/stream', async (request, reply) => {
    const of = id(request);
    runs.get(of);
    // A browser that lost the connection says what it saw last; a page that comes back to it asks for the rest.
    const from = z.coerce.number().int().min(0).catch(0);
    const after = Math.max(from.parse(request.headers['last-event-id']), z.object({ after: from }).parse(request.query).after);
    stream(request, reply, (send) => {
      for (const item of runs.events(of, after)) send('item', item, item.seq);
      let told = '';
      // The prompt can be long, and changes once at most: it is not said again.
      const tell = (run: Run) => (send('run', { ...run, prompt: run.prompt === told ? undefined : run.prompt }), void (told = run.prompt));
      tell(runs.get(of));
      const onEvent = (runId: string, item: { seq: number }) => runId === of && send('item', item, item.seq);
      const onRun = (run: Run) => run.id === of && tell(run);
      runs.bus.on('event', onEvent).on('run', onRun);
      return () => runs.bus.off('event', onEvent).off('run', onRun);
    });
  });

  if (webRoot && existsSync(webRoot)) await app.register(fastifyStatic, { root: webRoot });
  app.setNotFoundHandler((request, reply) =>
    webRoot && existsSync(webRoot) && request.method === 'GET' && !request.url.startsWith('/api/') && !request.url.startsWith('/assets/')
      ? reply.sendFile('index.html')
      : reply.code(404).send({ message: 'ไม่พบสิ่งที่ขอ' }),
  );
  return app;
}
