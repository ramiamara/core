import fs from 'node:fs';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Company } from '../src/company.js';
import { companyPath } from '../src/paths.js';
import { freshWorkspace, ScriptedProvider, testCompany } from './helpers.js';

let company: Company | null = null;
beforeEach(() => freshWorkspace());
afterEach(() => company?.close());

describe('multi-agent orchestration', () => {
  it('runs the marketing-strategy chain: GM → Marketing Manager → team → review → CEO', async () => {
    const provider = new ScriptedProvider({
      'general-manager': (req, h) => {
        const kids = company!.tasks.children(req.ctx.taskId!);
        if (!kids.length) {
          req.actions.delegateTask(req.ctx, { assignee: 'marketing-manager', title: 'Marketing strategy for new product', description: 'Full strategy', deliverable: 'strategy.md' });
          return;
        }
        expect(kids[0].status).toBe('done');
        h.writeDeliverable('executive-report.md', `# Executive report\nBased on ${kids[0].deliverables.join(', ')}`);
        req.actions.completeTask(req.ctx, 'Consolidated strategy ready', ['executive-report.md']);
      },
      'marketing-manager': (req, h) => {
        const kids = company!.tasks.children(req.ctx.taskId!);
        if (!kids.length) {
          const research = req.actions.delegateTask(req.ctx, { assignee: 'media-buyer', title: 'Channel research', description: '...', deliverable: 'channels.md' });
          const researchId = research.split(' ')[2];
          req.actions.delegateTask(req.ctx, { assignee: 'copywriter', title: 'Messaging', description: '...', deliverable: 'copy.md', dependsOn: [researchId] });
          req.actions.delegateTask(req.ctx, { assignee: 'automation-specialist', title: 'Automation workflows', description: '...', deliverable: 'workflows.md' });
          return;
        }
        // Review: the copywriter's first draft is sent back once.
        const copy = kids.find((k) => k.assignee === 'copywriter')!;
        if (!copy.feedback?.includes('sharper')) {
          req.actions.requestRevision(req.ctx, copy.id, 'Make the headline sharper');
          return;
        }
        for (const k of kids) expect(fs.existsSync(companyPath(k.deliverables[0]))).toBe(true);
        h.writeDeliverable('strategy.md', '# Strategy\n' + kids.map((k) => `- ${k.title}: ${k.resultSummary}`).join('\n'));
        req.actions.completeTask(req.ctx, 'Strategy integrated', ['strategy.md']);
      },
      'media-buyer': (req, h) => { h.writeDeliverable('channels.md', '# Channels'); req.actions.completeTask(req.ctx, 'Channels researched', ['channels.md']); },
      copywriter: (req, h) => { h.writeDeliverable('copy.md', '# Copy'); req.actions.completeTask(req.ctx, 'Copy written', ['copy.md']); },
      'automation-specialist': (req, h) => { h.writeDeliverable('workflows.md', '# Workflows'); req.actions.completeTask(req.ctx, 'Workflows', ['workflows.md']); },
    });
    company = testCompany(provider);
    company.runtime.start(20);
    const root = company.tasks.create({ title: 'Prepare a complete marketing strategy', description: 'For our new product', assignee: 'general-manager', createdBy: 'ceo' });
    await company.runtime.idle(10_000);

    const done = company.tasks.get(root.id)!;
    expect(done.status).toBe('review'); // waits for the CEO
    expect(done.deliverables).toEqual([`deliverables/${root.id}/executive-report.md`]);
    const order = provider.calls.map((c) => c.employee);
    expect(order.indexOf('copywriter')).toBeGreaterThan(order.indexOf('media-buyer')); // dependency respected
    expect(order.filter((e) => e === 'copywriter')).toHaveLength(2); // revision round
    expect(order.filter((e) => e === 'marketing-manager').length).toBeGreaterThanOrEqual(3);
    // The manager's resumed runs continue the same Claude session.
    const mmCalls = provider.calls.filter((c) => c.employee === 'marketing-manager');
    expect(mmCalls[1].resume).toBe(mmCalls[0].resume ?? 'sess-marketing-manager-2');
    expect(company.runtime.employeeStates()['copywriter'].state).toBe('idle');
  });

  it('refuses fake completion and fails honestly after retries', async () => {
    const provider = new ScriptedProvider({
      copywriter: (req) => {
        expect(() => req.actions.completeTask(req.ctx, 'done!', ['nonexistent.md'])).toThrow(/does not exist/);
        // ends the run without reporting anything
      },
    });
    company = testCompany(provider);
    company.runtime.start(20);
    const t = company.tasks.create({ title: 'Write a tagline', description: 'x', assignee: 'copywriter', createdBy: 'ceo', maxAttempts: 2 });
    await company.runtime.idle(10_000);
    const after = company.tasks.get(t.id)!;
    expect(after.status).toBe('failed');
    expect(after.failureReason).toMatch(/without complete_task/);
    expect(provider.calls).toHaveLength(2);
  });

  it('records execution errors and retries them', async () => {
    let n = 0;
    const provider = new ScriptedProvider({
      accountant: (req, h) => {
        if (++n === 1) return { status: 'failed', error: 'API overloaded' };
        h.writeDeliverable('ledger.md', '# Ledger\nNo imported records found.');
        req.actions.completeTask(req.ctx, 'No records to process', ['ledger.md']);
      },
    });
    company = testCompany(provider);
    company.runtime.start(20);
    const t = company.tasks.create({ title: 'Process invoices', description: 'x', assignee: 'accountant', createdBy: 'cfo' });
    await company.runtime.idle(10_000);
    expect(company.tasks.get(t.id)!.status).toBe('done');
    const runs = company.db.prepare('SELECT status, error FROM runs WHERE task_id = ? ORDER BY started_at').all(t.id) as any[];
    expect(runs.map((r) => r.status)).toEqual(['failed', 'succeeded']);
  });

  it('turns a CEO chat request into a tracked task and keeps the conversation session', async () => {
    const provider = new ScriptedProvider({
      'general-manager': (req) => {
        if (!req.ctx.taskId) {
          if (req.prompt.includes('competitor')) req.actions.openTask(req.ctx, { title: 'Competitor overview', description: 'Plan', deliverable: 'overview.md' });
          return { finalText: 'Understood.' };
        }
      },
    });
    company = testCompany(provider);
    const r1 = await company.runtime.chat('dm:ceo:general-manager', 'Hello Alexandra');
    expect(r1.reply).toBe('Understood.');
    await company.runtime.chat('dm:ceo:general-manager', 'Please prepare a competitor overview');
    const calls = provider.calls.filter((c) => !c.taskId);
    expect(calls[1].resume).toBe(calls[0].resume ?? 'sess-general-manager-1');
    const t = company.tasks.list({ assignee: 'general-manager' })[0];
    expect(t.createdBy).toBe('ceo');
    expect(t.description).toContain('competitor overview');
    expect(company.messaging.history('dm:ceo:general-manager').map((m) => m.sender)).toEqual(['ceo', 'general-manager', 'ceo', 'general-manager']);
    expect(company.messaging.search('competitor').length).toBeGreaterThan(0);
  });
});

describe('persistence and control', () => {
  it('recovers interrupted work after a restart', async () => {
    let c1 = testCompany(new ScriptedProvider({}));
    const t = c1.tasks.create({ title: 'Long task', description: 'x', assignee: 'cto', createdBy: 'ceo' });
    c1.tasks.transition(t.id, 'in_progress', 'cto', 'started');
    c1.close();
    const provider = new ScriptedProvider({ cto: (req, h) => { h.writeDeliverable('plan.md', '# Plan'); req.actions.completeTask(req.ctx, 'ok', ['plan.md']); } });
    company = testCompany(provider);
    company.runtime.start(20);
    await company.runtime.idle(10_000);
    expect(company.tasks.get(t.id)!.status).toBe('review');
    expect(company.bus.recent(50).some((e) => e.type === 'company.recovered')).toBe(true);
  });

  it('emergency stop aborts running agents and persists across restarts', async () => {
    const provider = new ScriptedProvider({
      'product-manager': (req) => new Promise((resolve) => req.abort.signal.addEventListener('abort', () => resolve({ status: 'aborted', error: 'aborted' }))),
    });
    company = testCompany(provider);
    company.runtime.start(20);
    const t = company.tasks.create({ title: 'Roadmap', description: 'x', assignee: 'product-manager', createdBy: 'cto' });
    await new Promise((r) => setTimeout(r, 100));
    expect(company.runtime.runningRuns()).toHaveLength(1);
    expect(company.runtime.halt('test')).toBe(1);
    await company.runtime.idle(5_000);
    expect(company.tasks.get(t.id)!.status).toBe('ready');
    company.close();
    company = testCompany(provider);
    expect(company.runtime.isHalted()).toBe(true);
    await expect(company.runtime.chat('dm:ceo:cto', 'hi')).rejects.toThrow(/halted/);
  });
});
