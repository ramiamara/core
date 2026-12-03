import Fastify, { type FastifyInstance } from 'fastify';
import websocket from '@fastify/websocket';
import { getSessionMessages, listSessions } from '@anthropic-ai/claude-agent-sdk';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import fastifyStatic from '@fastify/static';
import { z } from 'zod';
import type { Company } from './company.js';
import { dmChannelId } from './messaging.js';
import { companyPath, companyRoot } from './paths.js';
import { redact } from './events.js';
import { isAlwaysDenied, resolveSafe } from './security/policy.js';
import { EmployeeMemory } from './memory.js';

/** CEO access token, created on first start in database/ (git-ignored, owner-only permissions). */
export function ceoToken(): string {
  const f = companyPath('database', 'ceo-token');
  if (process.env.AICO_CEO_TOKEN) return process.env.AICO_CEO_TOKEN;
  if (fs.existsSync(f)) return fs.readFileSync(f, 'utf8').trim();
  fs.mkdirSync(companyPath('database'), { recursive: true });
  const t = randomBytes(24).toString('base64url');
  fs.writeFileSync(f, t + '\n', { mode: 0o600 });
  return t;
}

function safeEqual(a: string, b: string) {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

const NewTaskBody = z.object({
  assignee: z.string(), title: z.string().min(3), description: z.string().min(3), expectedDeliverable: z.string().default(''),
  priority: z.enum(['low', 'normal', 'high', 'urgent']).default('normal'), dueAt: z.string().datetime().nullable().optional(),
  dependsOn: z.array(z.string()).optional(),
});

export async function buildApi(company: Company, token = ceoToken()): Promise<FastifyInstance> {
  const app = Fastify({ logger: false, bodyLimit: 1_000_000 });
  await app.register(websocket);

  // Every API route and the WebSocket require the CEO token. The server binds to 127.0.0.1 by default.
  app.addHook('onRequest', async (req, reply) => {
    if (!req.url.startsWith('/api')) return;
    const header = req.headers.authorization?.replace(/^Bearer\s+/i, '') ?? '';
    const q = (req.query as any)?.token ?? '';
    if (!safeEqual(header || q, token)) return reply.code(401).send({ error: 'CEO token required' });
  });

  const { registry, tasks, approvals, messaging, runtime, audit, bus } = company;

  app.get('/api/overview', async () => company.overview());
  app.get('/api/performance', async () => company.performance());
  app.get('/api/org-chart', async () => registry.orgChart());
  app.get('/api/departments', async () => [...registry.departments.values()]);

  app.get('/api/employees', async () => {
    const states = runtime.employeeStates();
    return registry.active().map((e) => ({
      id: e.id, name: e.name, title: e.title, department: e.department, manager: e.manager, appearance: e.appearance, skills: e.skills, kpis: e.kpis,
      state: states[e.id] ?? { state: 'idle', detail: null, currentTaskId: null },
    }));
  });

  app.get('/api/employees/:id', async (req, reply) => {
    const e = registry.get((req.params as any).id);
    if (!e) return reply.code(404).send({ error: 'Unknown employee' });
    const runs = company.db.prepare('SELECT id, kind, task_id, status, cost_usd, turns, started_at, ended_at, error FROM runs WHERE employee_id = ? ORDER BY started_at DESC LIMIT 50').all(e.id);
    return {
      ...e,
      state: runtime.employeeStates()[e.id] ?? { state: 'idle' },
      tasks: tasks.list({ assignee: e.id, limit: 100 }),
      runs,
      memory: new EmployeeMemory(e.id).list(),
      performance: company.performance().find((p) => p.employeeId === e.id),
    };
  });

  app.get('/api/employees/:id/memory/:name', async (req) => ({ content: new EmployeeMemory((req.params as any).id).read((req.params as any).name) }));

  // ── tasks ──
  app.get('/api/tasks', async (req) => {
    const q = req.query as any;
    return tasks.list({ assignee: q.assignee, projectId: q.project, status: q.status ? String(q.status).split(',') as any : undefined, limit: Number(q.limit ?? 500) });
  });
  app.get('/api/tasks/:id', async (req, reply) => {
    const t = tasks.get((req.params as any).id);
    if (!t) return reply.code(404).send({ error: 'Unknown task' });
    const runs = company.db.prepare('SELECT * FROM runs WHERE task_id = ? ORDER BY started_at').all(t.id);
    return { ...t, children: tasks.children(t.id), dependsOn: tasks.dependencies(t.id), runs };
  });
  app.post('/api/tasks', async (req, reply) => {
    const b = NewTaskBody.parse(req.body);
    if (!registry.get(b.assignee)) return reply.code(400).send({ error: `Unknown employee ${b.assignee}` });
    const t = tasks.create({ ...b, createdBy: 'ceo', dueAt: b.dueAt ?? null });
    audit.record('ceo', 'task.assigned', t.id, { assignee: b.assignee, title: b.title });
    return t;
  });
  app.post('/api/tasks/:id/accept', async (req, reply) => {
    const t = tasks.get((req.params as any).id);
    if (!t || t.status !== 'review') return reply.code(400).send({ error: 'Task is not awaiting CEO review' });
    audit.record('ceo', 'task.accepted', t.id, {});
    return tasks.transition(t.id, 'done', 'ceo', `CEO accepted "${t.title}"`);
  });
  app.post('/api/tasks/:id/revise', async (req, reply) => {
    const t = tasks.get((req.params as any).id);
    const { feedback } = z.object({ feedback: z.string().min(3) }).parse(req.body);
    if (!t || !['review', 'done', 'failed', 'blocked'].includes(t.status)) return reply.code(400).send({ error: 'Task cannot be revised in its current state' });
    audit.record('ceo', 'task.revision_requested', t.id, { feedback });
    return tasks.transition(t.id, 'ready', 'ceo', `CEO requested changes to "${t.title}"`, { feedback: `CEO feedback: ${feedback}`, attempts: 0 });
  });
  app.post('/api/tasks/:id/cancel', async (req, reply) => {
    const t = tasks.get((req.params as any).id);
    if (!t || ['done', 'cancelled'].includes(t.status)) return reply.code(400).send({ error: 'Task cannot be cancelled' });
    audit.record('ceo', 'task.cancelled', t.id, {});
    return tasks.transition(t.id, 'cancelled', 'ceo', `CEO cancelled "${t.title}"`);
  });
  app.get('/api/runs/:id/events', async (req) => company.db.prepare('SELECT * FROM run_events WHERE run_id = ? ORDER BY id').all((req.params as any).id).map((r: any) => ({ ...r, data: JSON.parse(r.data) })));

  // ── approvals (CEO only: agents have no route or tool to decide) ──
  app.get('/api/approvals', async (req) => approvals.list((req.query as any).status));
  app.post('/api/approvals/:id/:decision', async (req, reply) => {
    const { id, decision } = req.params as any;
    if (!['approve', 'reject'].includes(decision)) return reply.code(400).send({ error: 'approve or reject' });
    const note = (req.body as any)?.note ?? null;
    try {
      return approvals.decide(id, decision === 'approve' ? 'approved' : 'rejected', note);
    } catch (e) {
      return reply.code(400).send({ error: (e as Error).message });
    }
  });

  // ── communication ──
  app.get('/api/channels', async () => messaging.channels());
  app.get('/api/channels/:id/messages', async (req) => messaging.history(decodeURIComponent((req.params as any).id), Number((req.query as any).limit ?? 100), (req.query as any).before ? Number((req.query as any).before) : undefined));
  app.get('/api/search', async (req) => messaging.search(String((req.query as any).q ?? '')));
  app.post('/api/chat/:employeeId', async (req, reply) => {
    const { text } = z.object({ text: z.string().min(1).max(20_000) }).parse(req.body);
    const id = (req.params as any).employeeId;
    if (!registry.get(id)) return reply.code(404).send({ error: 'Unknown employee' });
    try {
      return await runtime.chat(dmChannelId('ceo', id), text);
    } catch (e) {
      return reply.code(409).send({ error: (e as Error).message });
    }
  });
  app.post('/api/channels/:id/post', async (req, reply) => {
    const { text } = z.object({ text: z.string().min(1).max(20_000) }).parse(req.body);
    try {
      return await runtime.chat(decodeURIComponent((req.params as any).id), text);
    } catch (e) {
      return reply.code(409).send({ error: (e as Error).message });
    }
  });

  // ── activity, audit, safety ──
  app.get('/api/activity', async (req) => bus.recent(Number((req.query as any).limit ?? 100), (req.query as any).before ? Number((req.query as any).before) : undefined));
  app.get('/api/audit', async () => audit.list());
  app.get('/api/audit/verify', async () => audit.verify());
  app.post('/api/emergency-stop', async (req) => ({ aborted: runtime.halt(String((req.body as any)?.reason ?? 'CEO emergency stop')) }));
  app.post('/api/resume', async () => { runtime.resume(); return { ok: true }; });

  // ── work products (read-only, for the CEO): deliverables, projects, reports, shared knowledge ──
  const READABLE = /^(deliverables|projects|reports|shared-knowledge|company|departments)\//;
  app.get('/api/files', async (req, reply) => {
    const requested = String((req.query as any).path ?? '');
    const root = fs.realpathSync(companyRoot());
    const abs = resolveSafe(requested, root);
    const rel = path.relative(root, abs).split(path.sep).join('/');
    if (rel.startsWith('..') || path.isAbsolute(rel) || isAlwaysDenied(rel) || !READABLE.test(rel))
      return reply.code(403).send({ error: 'That path is not a readable work product.' });
    if (!fs.existsSync(abs) || !fs.statSync(abs).isFile()) return reply.code(404).send({ error: 'File not found' });
    const size = fs.statSync(abs).size;
    const content = fs.readFileSync(abs, 'utf8').slice(0, 200_000);
    return { path: rel, size, truncated: size > 200_000, content: redact(content) };
  });

  // ── existing Claude Code sessions (read-only, via the SDK's documented session APIs) ──
  app.get('/api/claude-sessions', async (req) => {
    const dir = (req.query as any).dir as string | undefined;
    return (await listSessions(dir ? { dir } : undefined)).slice(0, 100);
  });
  app.get('/api/claude-sessions/:id', async (req) => getSessionMessages((req.params as any).id));

  // ── live events ──
  app.get('/api/live', { websocket: true }, (socket) => {
    const send = (e: unknown) => socket.readyState === 1 && socket.send(JSON.stringify(e));
    const onEvent = (e: unknown) => send({ type: 'event', event: e });
    bus.on('event', onEvent);
    send({ type: 'hello', overview: company.overview(), states: runtime.employeeStates() });
    socket.on('close', () => bus.off('event', onEvent));
  });

  // ── the CEO web app (built by application/web), served from the same local origin ──
  const webDist = process.env.AICO_WEB_DIST ?? path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../web/dist');
  if (fs.existsSync(path.join(webDist, 'index.html'))) {
    await app.register(fastifyStatic, { root: webDist, prefix: '/' });
    app.setNotFoundHandler((req, reply) => {
      if (req.method === 'GET' && !req.url.startsWith('/api')) return reply.sendFile('index.html');
      reply.code(404).send({ error: 'Not found' });
    });
  }

  app.setErrorHandler((err, _req, reply) => {
    if (err instanceof z.ZodError) return reply.code(400).send({ error: 'Invalid request', issues: err.issues });
    reply.code((err as any).statusCode ?? 500).send({ error: (err as Error).message });
  });

  return app;
}
