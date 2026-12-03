/**
 * Real end-to-end validation against the Claude Agent SDK (spends a small amount of API usage).
 * Runs in a temporary copy of the company workspace so your real company is untouched.
 *
 *   npm run e2e:real                 # default model claude-haiku-5-5
 *   E2E_MODEL=claude-sonnet-5-5 npm run e2e:real
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const source = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'aico-e2e-'));
fs.cpSync(source, tmp, { recursive: true, filter: (p) => !p.includes(`${path.sep}application${path.sep}`) && !p.endsWith(`${path.sep}application`) && !p.includes(`${path.sep}database${path.sep}`) });
process.env.AICO_ROOT = tmp;

const { Company } = await import('../src/company.js');
const { DEFAULT_CONFIG } = await import('../src/config.js');
const { companyPath } = await import('../src/paths.js');

const model = process.env.E2E_MODEL ?? 'claude-haiku-5-5';
const config = { ...DEFAULT_CONFIG, runtime: { ...DEFAULT_CONFIG.runtime, defaultModel: model, maxConcurrentAgents: 2, maxTurnsPerRun: 25, maxBudgetUsdPerRun: 0.5, retryBackoffSeconds: 2 } };
const dbFile = companyPath('database', 'company.db');
let company = new Company({ config, dbFile });
const report: Record<string, unknown> = { workspace: tmp, model };
const log = (s: string) => console.log(`[e2e] ${s}`);
company.bus.on('event', (e) => {
  if (['task.created', 'task.done', 'task.review', 'task.failed', 'task.waiting_children', 'task.ready', 'security.denied', 'run.failed'].includes(e.type)) log(`${e.type}: ${e.summary}`);
});

company.runtime.start(250);

// 1. A single employee executes a task and produces a real deliverable.
log('Scenario 1 — direct task to the Copywriter');
const t1 = company.tasks.create({
  title: 'Three taglines for an AI-powered virtual office product',
  description: 'Write three alternative taglines (max 8 words each) for a product that lets a founder run a company of AI employees in a 3D virtual office. Include one sentence of rationale for each.',
  expectedDeliverable: 'taglines.md', assignee: 'copywriter', createdBy: 'ceo', priority: 'high',
});
await company.runtime.idle(300_000);
const r1 = company.tasks.get(t1.id)!;
report.scenario1 = { status: r1.status, deliverables: r1.deliverables, summary: r1.resultSummary, failure: r1.failureReason };

// 2. Manager delegates to a team member, then reviews and integrates.
log('Scenario 2 — Marketing Manager delegates to the Copywriter and reviews');
const t2 = company.tasks.create({
  title: 'Launch email for the AI virtual office product',
  description: 'Produce a short launch email (subject + max 120-word body). You must delegate the drafting to the Copywriter, then review the draft and deliver the final version with a one-paragraph review note. Do not send anything.',
  expectedDeliverable: 'launch-email.md', assignee: 'marketing-manager', createdBy: 'ceo',
});
await company.runtime.idle(600_000);
const r2 = company.tasks.get(t2.id)!;
report.scenario2 = {
  status: r2.status, deliverables: r2.deliverables, summary: r2.resultSummary, failure: r2.failureReason,
  children: company.tasks.children(t2.id).map((c) => ({ id: c.id, assignee: c.assignee, status: c.status, deliverables: c.deliverables })),
};

// 3. Conversation with persistent session, surviving an application restart.
log('Scenario 3 — chat with the General Manager, restart, continue the conversation');
const c1 = await company.runtime.chat('dm:ceo:general-manager', 'Remember this code word for later: PELICAN-42. Just acknowledge briefly.');
company.close();
company = new Company({ config, dbFile });
const c2 = await company.runtime.chat('dm:ceo:general-manager', 'What code word did I give you earlier? Answer with the word only.');
report.scenario3 = { firstReply: c1.reply, afterRestartReply: c2.reply, rememberedAcrossRestart: /PELICAN-42/i.test(c2.reply), messages: company.messaging.history('dm:ceo:general-manager').length };

const runs = company.db.prepare('SELECT employee_id, kind, status, cost_usd, turns, error FROM runs ORDER BY started_at').all();
report.runs = runs;
report.totalCostUsd = (runs as any[]).reduce((s, r) => s + (r.cost_usd ?? 0), 0);
report.policyDenials = company.bus.recent(500).filter((e) => e.type === 'security.denied').map((e) => e.summary);
report.auditChain = company.audit.verify();
for (const t of [r1, r2]) for (const d of company.tasks.get(t.id)!.deliverables) report[`file:${d}`] = fs.readFileSync(companyPath(d), 'utf8');
company.close();

const out = path.join(source, 'reports', 'validation', `e2e-real-${new Date().toISOString().slice(0, 10)}.json`);
  fs.mkdirSync(path.dirname(out), { recursive: true });
fs.writeFileSync(out, JSON.stringify(report, null, 2));
log(`Report written to ${out}`);
console.log(JSON.stringify({ s1: (report.scenario1 as any).status, s2: (report.scenario2 as any).status, s3: (report.scenario3 as any).rememberedAcrossRestart, cost: report.totalCostUsd }, null, 2));
