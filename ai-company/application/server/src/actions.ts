import fs from 'node:fs';
import path from 'node:path';
import type { Approvals } from './approvals.js';
import { type DB, newId, now } from './db.js';
import type { AuditLog, EventBus } from './events.js';
import { EmployeeMemory } from './memory.js';
import { dmChannelId, type Messaging } from './messaging.js';
import { companyPath, relToCompany } from './paths.js';
import type { Registry } from './registry.js';
import type { TaskStore } from './tasks.js';
import type { ApprovalKind, EmployeePermissions, Priority } from './types.js';

/** Mutable record of what an agent did during one run; the runtime reads it when the run ends. */
export interface RunContext {
  runId: string;
  employeeId: string;
  taskId: string | null;
  channelId: string | null;
  /** The CEO's verbatim message, for chat runs. */
  ceoMessage?: string;
  outcome: null | 'completed' | 'failed' | 'blocked';
  delegated: string[];
  approvalsRequested: string[];
  revisionsRequested: string[];
}

export class ActionError extends Error {}

/**
 * Everything an agent can do to the company, enforced on the backend.
 * The Claude tool layer (agents/companyTools.ts) is a thin wrapper over these methods.
 */
export class CompanyActions {
  constructor(
    private db: DB,
    private bus: EventBus,
    private audit: AuditLog,
    private registry: Registry,
    private tasks: TaskStore,
    private messaging: Messaging,
    private approvals: Approvals,
  ) {}

  private currentTask(ctx: RunContext) {
    if (!ctx.taskId) throw new ActionError('This tool needs an assigned task; you are in a conversation, not executing a task.');
    const t = this.tasks.get(ctx.taskId);
    if (!t || t.assignee !== ctx.employeeId) throw new ActionError('You are not the owner of this task.');
    return t;
  }

  reportProgress(ctx: RunContext, message: string, percent?: number): string {
    const t = this.currentTask(ctx);
    const p = Math.max(0, Math.min(99, Math.round(percent ?? t.progress)));
    this.tasks.update(t.id, { progress: p });
    this.bus.publish({ type: 'task.progress', actor: ctx.employeeId, employeeId: ctx.employeeId, taskId: t.id, summary: message, data: { percent: p } });
    return `Progress recorded (${p}%).`;
  }

  /** Resolve deliverable paths and verify they are real, non-empty files in this task's deliverables folder. */
  private verifyDeliverables(taskId: string, files: string[]): string[] {
    const base = companyPath('deliverables', taskId);
    const out: string[] = [];
    for (const f of files) {
      const abs = path.isAbsolute(f) ? path.resolve(f) : f.startsWith('deliverables/') ? companyPath(f) : path.join(base, f);
      if (!abs.startsWith(base + path.sep)) throw new ActionError(`Deliverable "${f}" must be inside deliverables/${taskId}/.`);
      if (!fs.existsSync(abs) || !fs.statSync(abs).isFile()) throw new ActionError(`Deliverable "${f}" does not exist. Write the file first, then complete the task.`);
      if (fs.statSync(abs).size === 0) throw new ActionError(`Deliverable "${f}" is empty.`);
      out.push(relToCompany(abs));
    }
    return out;
  }

  completeTask(ctx: RunContext, summary: string, deliverables: string[]): string {
    const t = this.currentTask(ctx);
    if (!deliverables.length) throw new ActionError(`Every task needs at least one deliverable file in deliverables/${t.id}/.`);
    const open = this.tasks.children(t.id).filter((c) => !['done', 'failed', 'cancelled'].includes(c.status));
    if (open.length) throw new ActionError(`You still have ${open.length} delegated task(s) open: ${open.map((c) => `${c.id} (${c.status})`).join(', ')}. Wait for them, or end your turn and you will be resumed when they finish.`);
    if (ctx.revisionsRequested.length) throw new ActionError('You requested revisions in this turn; end your turn and you will be resumed when they are done.');
    const files = this.verifyDeliverables(t.id, deliverables);
    const toCeo = t.createdBy === 'ceo' && !t.parentId;
    this.tasks.transition(t.id, toCeo ? 'review' : 'done', ctx.employeeId, toCeo ? `"${t.title}" is ready for CEO review` : `${this.registry.get(ctx.employeeId)?.name ?? ctx.employeeId} completed "${t.title}"`, {
      resultSummary: summary, deliverables: files, progress: 100, failureReason: null,
    });
    ctx.outcome = 'completed';
    this.audit.record(ctx.employeeId, 'task.completed', t.id, { deliverables: files });
    return toCeo ? 'Submitted to the CEO for review.' : 'Task completed. Your manager will review it.';
  }

  failTask(ctx: RunContext, reason: string): string {
    const t = this.currentTask(ctx);
    this.tasks.transition(t.id, 'failed', ctx.employeeId, `${ctx.employeeId} could not complete "${t.title}": ${reason}`, { failureReason: reason });
    ctx.outcome = 'failed';
    return 'Task marked as failed. Your manager has been informed.';
  }

  blockTask(ctx: RunContext, reason: string): string {
    const t = this.currentTask(ctx);
    this.tasks.transition(t.id, 'blocked', ctx.employeeId, `"${t.title}" is blocked: ${reason}`, { failureReason: reason });
    const e = this.registry.require(ctx.employeeId);
    this.messaging.post(dmChannelId(ctx.employeeId, e.manager), ctx.employeeId, `I'm blocked on "${t.title}" (${t.id}): ${reason}`);
    ctx.outcome = 'blocked';
    return 'Task marked as blocked and your manager has been notified.';
  }

  delegateTask(ctx: RunContext, d: { assignee: string; title: string; description: string; deliverable: string; priority?: Priority; dueInHours?: number; dependsOn?: string[] }): string {
    if (!this.registry.get(d.assignee)) throw new ActionError(`No employee "${d.assignee}". Use list_colleagues.`);
    if (!ctx.taskId) throw new ActionError('In a conversation, register the request with open_task first; you delegate while executing that task.');
    if (!this.registry.canDelegate(ctx.employeeId, d.assignee)) throw new ActionError(`You cannot delegate to ${d.assignee}: outside your delegation scope. Ask your manager or message them instead.`);
    const parent = ctx.taskId ? this.currentTask(ctx) : null;
    const child = this.tasks.create({
      title: d.title, description: d.description, expectedDeliverable: d.deliverable, assignee: d.assignee, createdBy: ctx.employeeId,
      parentId: parent?.id ?? null, priority: d.priority ?? parent?.priority ?? 'normal',
      dueAt: d.dueInHours ? new Date(Date.now() + d.dueInHours * 3_600_000).toISOString() : parent?.dueAt ?? null,
      dependsOn: d.dependsOn,
    });
    ctx.delegated.push(child.id);
    this.audit.record(ctx.employeeId, 'task.delegated', child.id, { to: d.assignee, parent: parent?.id ?? null });
    return `Delegated as ${child.id} to ${d.assignee}${parent ? '. When all delegated work finishes you will be resumed to review it.' : '.'}`;
  }

  /** Chat only: turn the CEO's request into a tracked task owned by this employee. */
  openTask(ctx: RunContext, d: { title: string; description: string; deliverable: string; priority?: Priority; dueInHours?: number }): string {
    if (ctx.taskId || !ctx.ceoMessage) throw new ActionError('open_task is only available when the CEO asks you for work in a conversation.');
    const t = this.tasks.create({
      title: d.title,
      description: `${d.description}\n\n---\nCEO's original request (from ${ctx.channelId}):\n> ${ctx.ceoMessage.replace(/\n/g, '\n> ')}`,
      expectedDeliverable: d.deliverable, assignee: ctx.employeeId, createdBy: 'ceo', priority: d.priority ?? 'normal',
      dueAt: d.dueInHours ? new Date(Date.now() + d.dueInHours * 3_600_000).toISOString() : null,
    });
    this.audit.record(ctx.employeeId, 'task.opened_from_chat', t.id, { channel: ctx.channelId });
    return `Task ${t.id} registered and queued for you. Tell the CEO it is tracked; you will execute it (and delegate) as a task.`;
  }

  requestRevision(ctx: RunContext, childId: string, feedback: string): string {
    const t = this.currentTask(ctx);
    const c = this.tasks.get(childId);
    if (!c || c.parentId !== t.id) throw new ActionError(`${childId} is not one of your delegated tasks.`);
    if (!['done', 'failed', 'blocked'].includes(c.status)) throw new ActionError(`${childId} is ${c.status}; only finished, failed or blocked work can be sent back.`);
    this.tasks.transition(c.id, 'ready', ctx.employeeId, `${ctx.employeeId} sent "${c.title}" back for revision`, { feedback, attempts: 0 });
    ctx.revisionsRequested.push(c.id);
    return `Sent back to ${c.assignee}. You will be resumed when the revision is done.`;
  }

  sendMessage(ctx: RunContext, to: string, text: string): string {
    const me = this.registry.require(ctx.employeeId);
    let channel: string;
    if (to === 'ceo') channel = dmChannelId('ceo', me.id);
    else if (to === 'company') {
      if (me.manager !== 'ceo') throw new ActionError('Only the General Manager posts to the company-wide channel.');
      channel = 'company';
    } else if (to.startsWith('dept:')) {
      const dept = to.slice(5);
      const head = this.registry.departments.get(dept)?.manager;
      if (dept !== me.department && head !== me.id && me.manager !== 'ceo') throw new ActionError('You can only post to your own department channel.');
      channel = to;
    } else {
      if (!this.registry.get(to)) throw new ActionError(`No employee "${to}". Use list_colleagues.`);
      channel = dmChannelId(me.id, to);
    }
    this.messaging.post(channel, me.id, text, ctx.runId);
    return `Message posted to ${channel}.`;
  }

  requestApproval(ctx: RunContext, a: { kind: ApprovalKind; title: string; context: string; consequences: string; payload?: unknown }): string {
    const approval = this.approvals.create({ ...a, requestedBy: ctx.employeeId, taskId: ctx.taskId });
    ctx.approvalsRequested.push(approval.id);
    return `Approval ${approval.id} submitted to the CEO. Do not perform the action until it is approved. End your turn; you will be resumed with the decision.`;
  }

  requestPermission(ctx: RunContext, add: { tools?: string[]; read?: string[]; write?: string[]; fetchDomains?: string[]; webSearch?: boolean }, justification: string): string {
    const e = this.registry.require(ctx.employeeId);
    const cur = e.permissions;
    const next: EmployeePermissions = {
      ...cur,
      tools: [...new Set([...cur.tools, ...(add.tools ?? [])])],
      filesystem: { read: [...new Set([...cur.filesystem.read, ...(add.read ?? [])])], write: [...new Set([...cur.filesystem.write, ...(add.write ?? [])])] },
      network: { webSearch: add.webSearch ?? cur.network.webSearch, fetchDomains: [...new Set([...cur.network.fetchDomains, ...(add.fetchDomains ?? [])])] },
    };
    return this.requestApproval(ctx, {
      kind: 'permission_change',
      title: `${e.name} requests more permissions`,
      context: justification,
      consequences: `Adds: ${JSON.stringify(add)}. ${e.name} could use these on all future work until revoked.`,
      payload: { employeeId: e.id, permissions: next, added: add },
    });
  }

  memoryList(ctx: RunContext) {
    return new EmployeeMemory(ctx.employeeId).list();
  }
  memoryRead(ctx: RunContext, name: string) {
    return new EmployeeMemory(ctx.employeeId).read(name) ?? `(no memory named "${name}")`;
  }
  memoryWrite(ctx: RunContext, name: string, content: string, mode: 'replace' | 'append') {
    const saved = new EmployeeMemory(ctx.employeeId).write(name, content, mode);
    this.bus.publish({ type: 'memory.saved', actor: ctx.employeeId, employeeId: ctx.employeeId, taskId: ctx.taskId, summary: `${ctx.employeeId} saved memory "${saved}"`, data: {}, persist: false });
    return `Saved memory "${saved}".`;
  }

  listColleagues(): string {
    return this.registry
      .active()
      .map((e) => `- ${e.id}: ${e.name}, ${e.title} (${e.department}), reports to ${e.manager}`)
      .join('\n');
  }

  listTasks(ctx: RunContext, scope: 'mine' | 'team'): string {
    const ids = scope === 'mine' ? [ctx.employeeId] : [ctx.employeeId, ...this.registry.active().filter((e) => this.registry.isInSubtree(ctx.employeeId, e.id)).map((e) => e.id)];
    const rows = ids.flatMap((id) => this.tasks.list({ assignee: id, limit: 30 }));
    if (!rows.length) return '(no tasks)';
    return rows.map((t) => `- ${t.id} [${t.status}${t.progress ? ` ${t.progress}%` : ''}] ${t.title} → ${t.assignee}${t.dueAt ? ` due ${t.dueAt}` : ''}${t.parentId ? ` (sub-task of ${t.parentId})` : ''}`).join('\n');
  }

  readTask(ctx: RunContext, taskId: string): string {
    const t = this.tasks.get(taskId);
    const related = this.tasks.relatedTaskIds(ctx.employeeId, ctx.taskId);
    if (!t || !related.includes(taskId)) throw new ActionError(`Task ${taskId} is not one you own, delegated or depend on.`);
    return JSON.stringify({ ...t, sessionId: undefined }, null, 2);
  }

  proposeHire(ctx: RunContext, p: any, justification: string): string {
    const a = this.approvals.create({
      kind: 'hire',
      title: `Recruit ${p.profile?.name} as ${p.profile?.title}`,
      requestedBy: ctx.employeeId, taskId: ctx.taskId,
      context: justification,
      consequences: `Creates employees/${p.profile?.id}/ with the proposed system prompt and permissions; ${p.profile?.name} appears in the office and org chart and can be assigned work.${p.newDepartment ? ` Also creates the "${p.newDepartment.name}" department.` : ''}`,
      payload: p,
    });
    ctx.approvalsRequested.push(a.id);
    return `Recruitment proposal ${a.id} sent to Security review and the CEO. End your turn; you will be resumed with the decision.`;
  }

  proposeDepartment(ctx: RunContext, d: { id: string; name: string; description: string; manager: string | null; zone: string }, justification: string): string {
    const a = this.approvals.create({
      kind: 'new_department', title: `Create the ${d.name} department`, requestedBy: ctx.employeeId, taskId: ctx.taskId,
      context: justification, consequences: `Adds departments/${d.id}/, a department channel and an office zone.`, payload: d,
    });
    ctx.approvalsRequested.push(a.id);
    return `Department proposal ${a.id} submitted.`;
  }

  submitSecurityReview(ctx: RunContext, approvalId: string, recommendation: 'approve' | 'approve-with-changes' | 'reject', notes: string): string {
    this.approvals.recordSecurityReview(approvalId, ctx.employeeId, recommendation, notes);
    return 'Security review recorded on the approval. The CEO decides.';
  }

  createProject(ctx: RunContext, name: string, description: string): string {
    const id = newId('proj');
    this.db.prepare('INSERT INTO projects (id, name, description, owner, created_at) VALUES (?,?,?,?,?)').run(id, name, description, ctx.employeeId, now());
    fs.mkdirSync(companyPath('projects', id), { recursive: true });
    fs.writeFileSync(companyPath('projects', id, 'README.md'), `# ${name}\n\n${description}\n\nOwner: ${ctx.employeeId}\n`);
    if (ctx.taskId) this.db.prepare('UPDATE tasks SET project_id = ? WHERE id = ? AND project_id IS NULL').run(id, ctx.taskId);
    this.bus.publish({ type: 'project.created', actor: ctx.employeeId, employeeId: ctx.employeeId, taskId: ctx.taskId, summary: `Project "${name}" created`, data: { projectId: id } });
    return `Project ${id} created (projects/${id}/). Delegated sub-tasks inherit it.`;
  }
}
