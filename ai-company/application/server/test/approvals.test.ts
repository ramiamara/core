import fs from 'node:fs';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { buildApi } from '../src/api.js';
import type { Company } from '../src/company.js';
import { companyPath } from '../src/paths.js';
import { freshWorkspace, ScriptedProvider, testCompany } from './helpers.js';

let company: Company | null = null;
beforeEach(() => freshWorkspace());
afterEach(() => company?.close());

const legalHire = {
  profile: {
    id: 'legal-specialist', name: 'Grace Adeyemi', title: 'Legal Specialist', department: 'management', manager: 'general-manager',
    kpis: ['Contracts reviewed'], skills: ['task-execution'], description: 'Reviews commercial contracts.',
  },
  responsibilities: ['Review commercial contracts', 'Flag legal risks'],
  systemPrompt: 'You are the Legal Specialist. You review contracts and flag risks; you are not a substitute for a licensed lawyer.',
  permissions: {
    tools: ['Read', 'Write', 'Edit', 'Glob', 'Grep'], companyTools: ['complete_task', 'fail_task', 'memory_write'],
    filesystem: { read: ['{self}', 'company', '{related-deliverables}'], write: ['{self}/memory', '{task-deliverables}'] },
    network: { webSearch: false, fetchDomains: [] }, shell: { enabled: false, allowedCommandPrefixes: [] }, delegation: 'none' as const,
  },
};

function hrAndSecurity() {
  return new ScriptedProvider({
    'hr-manager': (req, h) => {
      if (req.prompt.includes('CEO approved') || req.prompt.includes('CEO rejected')) {
        h.writeDeliverable('outcome.md', req.prompt.includes('approved') ? 'Hired' : 'Not hired');
        req.actions.completeTask(req.ctx, 'Recruitment closed', ['outcome.md']);
        return;
      }
      h.writeDeliverable('proposal.md', '# Legal Specialist proposal');
      req.actions.proposeHire(req.ctx, legalHire, 'Commercial contracts need review');
    },
    'security-officer': (req, h) => {
      const id = /approval request (appr_\w+)/.exec(req.prompt)![1];
      req.actions.submitSecurityReview(req.ctx, id, 'approve', 'Least privilege respected');
      h.writeDeliverable('review.md', 'approve');
      req.actions.completeTask(req.ctx, 'Reviewed', ['review.md']);
    },
  });
}

describe('approvals and recruitment', () => {
  it('HR recruits a Legal Specialist only after Security review and CEO approval', async () => {
    company = testCompany(hrAndSecurity());
    company.runtime.start(20);
    const t = company.tasks.create({ title: 'Recruit a Legal Specialist', description: 'Review our commercial contracts', assignee: 'hr-manager', createdBy: 'ceo' });
    await company.runtime.idle(10_000);

    const [a] = company.approvals.list('pending');
    expect(a.kind).toBe('hire');
    expect(a.securityReview?.recommendation).toBe('approve');
    expect(company.tasks.get(t.id)!.status).toBe('waiting_approval');
    expect(company.registry.get('legal-specialist')).toBeUndefined();
    expect(fs.existsSync(companyPath('employees', 'legal-specialist'))).toBe(false);

    company.approvals.decide(a.id, 'approved', 'Welcome');
    expect(company.registry.get('legal-specialist')?.manager).toBe('general-manager');
    expect(fs.existsSync(companyPath('employees', 'legal-specialist', 'permissions.json'))).toBe(true);
    expect(JSON.parse(fs.readFileSync(companyPath('company', 'organizational-chart.json'), 'utf8')).tree[0].reports.some((r: any) => r.id === 'legal-specialist')).toBe(true);
    await company.runtime.idle(10_000);
    expect(company.tasks.get(t.id)!.status).toBe('review');
    expect(company.audit.verify().ok).toBe(true);
  });

  it('rejecting a hire creates nothing and tells HR', async () => {
    company = testCompany(hrAndSecurity());
    company.runtime.start(20);
    const t = company.tasks.create({ title: 'Recruit a Legal Specialist', description: '...', assignee: 'hr-manager', createdBy: 'ceo' });
    await company.runtime.idle(10_000);
    const [a] = company.approvals.list('pending');
    company.approvals.decide(a.id, 'rejected', 'Not now');
    await company.runtime.idle(10_000);
    expect(company.registry.get('legal-specialist')).toBeUndefined();
    expect(company.tasks.get(t.id)!.feedback).toContain('CEO rejected');
  });

  it('a permission request changes nothing until approved, and no one but the CEO decides', async () => {
    const provider = new ScriptedProvider({
      copywriter: (req, h) => {
        if (req.prompt.includes('CEO rejected')) {
          h.writeDeliverable('note.md', 'Proceeding without web fetch');
          req.actions.completeTask(req.ctx, 'Done without extra access', ['note.md']);
          return;
        }
        const denied = h.tool('WebFetch', { url: 'https://competitor.example' });
        expect(denied.allowed).toBe(false);
        req.actions.requestPermission(req.ctx, { tools: ['WebFetch'], fetchDomains: ['competitor.example'] }, 'Need competitor pages');
      },
      'security-officer': (req) => {
        const id = /approval request (appr_\w+)/.exec(req.prompt)![1];
        req.actions.submitSecurityReview(req.ctx, id, 'reject', 'Use the Media Buyer, who already has web access');
        // forgets to complete: will be retried, that's fine for this test
      },
    });
    company = testCompany(provider);
    company.runtime.start(20);
    const t = company.tasks.create({ title: 'Competitor copy audit', description: '...', assignee: 'copywriter', createdBy: 'marketing-manager' });
    await company.runtime.idle(10_000);
    const [a] = company.approvals.list('pending');
    expect(a.kind).toBe('permission_change');
    expect(company.registry.require('copywriter').permissions.tools).not.toContain('WebFetch');
    expect(() => company!.approvals.decide(a.id, 'approved', null, 'copywriter')).toThrow(/Only the CEO/);
    expect(() => company!.actions.submitSecurityReview({ runId: 'r', employeeId: 'copywriter', taskId: null, channelId: null, outcome: null, delegated: [], approvalsRequested: [], revisionsRequested: [] }, a.id, 'approve', 'me')).toThrow(/own request/);
    company.approvals.decide(a.id, 'rejected', 'Ask the Media Buyer');
    await company.runtime.idle(10_000);
    expect(company.tasks.get(t.id)!.status).toBe('done');
    expect(company.registry.require('copywriter').permissions.tools).not.toContain('WebFetch');
    expect(company.audit.list().some((r) => r.action === 'tool.denied')).toBe(true);
  });

  it('rejects hire proposals that violate the security policy before they reach the CEO', () => {
    company = testCompany(new ScriptedProvider({}));
    const bad = { ...legalHire, permissions: { ...legalHire.permissions, filesystem: { read: ['..'], write: ['company'] } } };
    expect(() => company!.approvals.create({ kind: 'hire', title: 'x', requestedBy: 'hr-manager', context: '', consequences: '', payload: bad })).toThrow(/security policy/);
  });

  it('keeps an append-only audit log that refuses edits', () => {
    company = testCompany(new ScriptedProvider({}));
    company.audit.record('ceo', 'test.action', null, { apiKey: 'sk-ant-abcdefghijklmnop123' });
    expect(() => company!.db.prepare("UPDATE audit_log SET actor = 'x'").run()).toThrow(/append-only/);
    expect(() => company!.db.prepare('DELETE FROM audit_log').run()).toThrow(/append-only/);
    expect(JSON.stringify(company.audit.list())).not.toContain('sk-ant-');
    expect(company.audit.verify().ok).toBe(true);
  });
});

describe('API', () => {
  it('requires the CEO token and exposes the company', async () => {
    company = testCompany(new ScriptedProvider({}));
    const app = await buildApi(company, 'test-token');
    expect((await app.inject({ method: 'GET', url: '/api/overview' })).statusCode).toBe(401);
    const ok = await app.inject({ method: 'GET', url: '/api/overview', headers: { authorization: 'Bearer test-token' } });
    expect(ok.json().employees.active).toBe(16);
    const created = await app.inject({ method: 'POST', url: '/api/tasks', headers: { authorization: 'Bearer test-token' }, payload: { assignee: 'cfo', title: 'Monthly P&L', description: 'From imported records' } });
    expect(created.json().status).toBe('ready');
    await app.close();
  });
});
