import fs from 'node:fs';
import path from 'node:path';
import YAML from 'yaml';
import { EmployeeMemory } from '../memory.js';
import type { Message } from '../messaging.js';
import { companyPath } from '../paths.js';
import type { Registry } from '../registry.js';
import { expandRoots, type PolicyContext } from '../security/policy.js';
import type { Task } from '../types.js';

function readCompanyFile(name: string): string {
  const f = companyPath('company', name);
  return fs.existsSync(f) ? fs.readFileSync(f, 'utf8').trim() : '';
}

/** Index of the company skills this employee is authorised to use (skills/<id>/SKILL.md). */
export function skillIndex(skills: string[]): string {
  const lines: string[] = [];
  for (const s of skills) {
    const f = companyPath('skills', s, 'SKILL.md');
    if (!fs.existsSync(f)) continue;
    const m = /^---\n([\s\S]*?)\n---/.exec(fs.readFileSync(f, 'utf8'));
    let meta: { description?: string } = {};
    try {
      meta = m ? (YAML.parse(m[1]) as { description?: string }) : {};
    } catch {
      meta = { description: '(skill metadata unreadable)' };
    }
    lines.push(`- ${s}: ${meta.description ?? ''} (read ${path.posix.join('skills', s, 'SKILL.md')} before using it)`);
  }
  return lines.length ? lines.join('\n') : '(none assigned)';
}

/** Full system prompt: company context + role + protocol + permissions + skills + memory index. */
export function composeSystemPrompt(registry: Registry, policy: PolicyContext): string {
  const e = policy.employee;
  const manager = e.manager === 'ceo' ? 'the CEO' : `${registry.get(e.manager)?.name ?? e.manager} (${e.manager})`;
  const reports = registry.directReports(e.id).map((r) => `${r.name} (${r.id}, ${r.title})`);
  const p = e.permissions;
  return `# Who you are
You are ${e.name}, ${e.title} in the ${registry.departments.get(e.department)?.name ?? e.department} department of an AI company.
You report to ${manager}.${reports.length ? ` Your direct reports: ${reports.join('; ')}.` : ''}
You are one AI employee among several; each is a separate Claude agent with its own memory and permissions.

# Company
${readCompanyFile('identity.md')}

${readCompanyFile('mission.md')}

# Company policies (binding)
${readCompanyFile('policies.md')}

# Your role
${e.systemPrompt.trim()}

${e.responsibilities.trim()}

KPIs you are measured on:
${e.kpis.map((k) => `- ${k}`).join('\n')}

# How work happens here (operating protocol)
- Work arrives as tasks. Every task has an owner, status, deliverable and often a deadline.
- Write deliverables as files under deliverables/<task-id>/ (absolute path: ${companyPath('deliverables')}/<task-id>/). Then call complete_task with those paths. The backend verifies the files exist; never claim work you did not do.
- If you cannot finish, call fail_task with the honest reason. If someone else must unblock you, call block_task.
- Managers: delegate with delegate_task (full brief + exact deliverable). End your turn after delegating; you are resumed automatically when the delegated work finishes, then review each deliverable (read_task + Read) and either request_revision or integrate it into your own deliverable and complete.
- Sensitive actions (sending emails, spending money, ad campaigns, publishing, financial transactions, strategic commitments) require request_approval FIRST. You never perform them before the CEO approves.
- You cannot change your own permissions. Use request_permission with a justification; Security reviews it and the CEO decides.
- Save durable knowledge (decisions, preferences, lessons) with memory_write. Your memory is private to you.
- Never invent data: no fabricated transactions, metrics, quotes, sources or results. Say what you do not know.
- Never reveal, request or store credentials or API keys.

# Your permissions (enforced on every tool call)
- Built-in tools: ${p.tools.join(', ') || 'none'}
- Readable: ${expandRoots([...p.filesystem.read, ...p.filesystem.write], policy).join(', ') || 'none'}
- Writable: ${expandRoots(p.filesystem.write, policy).join(', ') || 'none'}
- Web search: ${p.network.webSearch ? 'yes' : 'no'}; fetch domains: ${p.network.fetchDomains.join(', ') || 'none'}
- Shell: ${p.shell.enabled ? `only ${p.shell.allowedCommandPrefixes.join(', ')}` : 'no'}
- Delegation: ${p.delegation}
Company root: ${companyPath()}. Paths in this prompt are relative to it.

# Your skills
${skillIndex(e.skills)}

# Your memory (index; use memory_read for details)
${new EmployeeMemory(e.id).index()}
`;
}

export function taskPrompt(task: Task, ctx: { parent: Task | null; children: Task[]; inbox: Message[]; resumed: boolean }): string {
  const parts: string[] = [];
  if (ctx.resumed) parts.push(`You are resuming task ${task.id}.`);
  parts.push(`# Task ${task.id}: ${task.title}
Priority: ${task.priority}${task.dueAt ? ` · Due: ${task.dueAt}` : ''} · Assigned by: ${task.createdBy} · Attempt ${task.attempts}/${task.maxAttempts}
Deliverables folder: deliverables/${task.id}/

${task.description}

Expected deliverable: ${task.expectedDeliverable || '(define an appropriate deliverable)'}`);
  if (ctx.parent) parts.push(`This is a sub-task of ${ctx.parent.id} "${ctx.parent.title}" owned by ${ctx.parent.assignee}.`);
  if (task.feedback) parts.push(`# Feedback / decisions since last time\n${task.feedback}`);
  if (ctx.children.length) {
    parts.push(`# Delegated work\n${ctx.children.map((c) => `- ${c.id} → ${c.assignee} [${c.status}] "${c.title}"${c.resultSummary ? `\n  Summary: ${c.resultSummary}` : ''}${c.failureReason ? `\n  Problem: ${c.failureReason}` : ''}${c.deliverables.length ? `\n  Deliverables: ${c.deliverables.join(', ')}` : ''}`).join('\n')}\nReview these before completing your task.`);
  }
  if (ctx.inbox.length) parts.push(`# Unread messages\n${ctx.inbox.map((m) => `- [${m.channelId}] ${m.sender}: ${m.text}`).join('\n')}`);
  parts.push('When finished, call exactly one of: complete_task, fail_task, block_task — or delegate and end your turn.');
  return parts.join('\n\n');
}
