import { type DB, newId, now } from './db.js';
import type { AuditLog, EventBus } from './events.js';
import type { Registry, EmployeeSpec, DepartmentDef } from './registry.js';
import { writeEmployee, writeDepartment, updatePermissions, isValidId } from './registry.js';
import { validateHirePermissions } from './security/policy.js';
import type { TaskStore } from './tasks.js';
import type { Approval, ApprovalKind, EmployeePermissions } from './types.js';

const toApproval = (r: any): Approval => ({
  id: r.id, kind: r.kind, title: r.title, requestedBy: r.requested_by, taskId: r.task_id, context: r.context,
  consequences: r.consequences, payload: JSON.parse(r.payload), status: r.status,
  securityReview: r.security_review ? JSON.parse(r.security_review) : null, decidedAt: r.decided_at, decisionNote: r.decision_note, createdAt: r.created_at,
});

/** Kinds that change who can do what in the company: the Security Officer reviews them before the CEO decides. */
const SECURITY_REVIEWED: ApprovalKind[] = ['hire', 'new_department', 'permission_change', 'tool_access', 'shell_command'];

export interface NewApproval {
  kind: ApprovalKind;
  title: string;
  requestedBy: string;
  taskId?: string | null;
  context: string;
  consequences: string;
  payload?: unknown;
}

export class Approvals {
  constructor(
    private db: DB,
    private bus: EventBus,
    private audit: AuditLog,
    private registry: Registry,
    private tasks: TaskStore,
    private securityOfficerId = 'security-officer',
  ) {}

  create(a: NewApproval): Approval {
    if (a.kind === 'hire') this.validateHirePayload(a.payload);
    if (a.kind === 'permission_change') this.validatePermissionPayload(a.payload);
    const id = newId('appr');
    this.db
      .prepare(`INSERT INTO approvals (id, kind, title, requested_by, task_id, context, consequences, payload, created_at) VALUES (?,?,?,?,?,?,?,?,?)`)
      .run(id, a.kind, a.title, a.requestedBy, a.taskId ?? null, a.context, a.consequences, JSON.stringify(a.payload ?? {}), now());
    this.audit.record(a.requestedBy, 'approval.requested', id, { kind: a.kind, title: a.title, taskId: a.taskId });
    this.bus.publish({ type: 'approval.requested', actor: a.requestedBy, employeeId: a.requestedBy, taskId: a.taskId ?? null, summary: `Waiting for CEO: ${a.title}`, data: { approvalId: id, kind: a.kind } });

    if (SECURITY_REVIEWED.includes(a.kind) && this.registry.get(this.securityOfficerId) && a.requestedBy !== this.securityOfficerId) {
      this.tasks.create({
        title: `Security review: ${a.title}`,
        description: `Review approval request ${id} (${a.kind}) from ${a.requestedBy} before the CEO decides.\n\nContext:\n${a.context}\n\nExpected consequences:\n${a.consequences}\n\nPayload:\n${JSON.stringify(a.payload ?? {}, null, 2)}\n\nRecord your recommendation with submit_security_review (approval_id "${id}"), then complete this task. You advise; only the CEO decides.`,
        expectedDeliverable: 'A security recommendation recorded on the approval.',
        assignee: this.securityOfficerId,
        createdBy: 'system',
        priority: 'high',
      });
    }
    return this.get(id)!;
  }

  get(id: string): Approval | null {
    const r = this.db.prepare('SELECT * FROM approvals WHERE id = ?').get(id);
    return r ? toApproval(r) : null;
  }

  list(status?: Approval['status']): Approval[] {
    const rows = status
      ? this.db.prepare('SELECT * FROM approvals WHERE status = ? ORDER BY created_at DESC').all(status)
      : this.db.prepare('SELECT * FROM approvals ORDER BY created_at DESC LIMIT 500').all();
    return (rows as any[]).map(toApproval);
  }

  recordSecurityReview(id: string, reviewer: string, recommendation: string, notes: string): Approval {
    const a = this.get(id);
    if (!a) throw new Error(`Unknown approval ${id}`);
    if (a.status !== 'pending') throw new Error(`Approval ${id} is already ${a.status}`);
    if (a.requestedBy === reviewer) throw new Error('You cannot review your own request.');
    this.db.prepare('UPDATE approvals SET security_review = ? WHERE id = ?').run(JSON.stringify({ recommendation, notes, reviewer }), id);
    this.audit.record(reviewer, 'approval.security_review', id, { recommendation });
    this.bus.publish({ type: 'approval.reviewed', actor: reviewer, employeeId: reviewer, taskId: a.taskId, summary: `Security review on "${a.title}": ${recommendation}`, data: { approvalId: id } });
    return this.get(id)!;
  }

  /**
   * CEO decision. Only reachable through the CEO-authenticated API: agents have no tool that calls this.
   * Effects (hire, new department, permission change) are applied only on approval.
   */
  decide(id: string, decision: 'approved' | 'rejected', note: string | null, decidedBy = 'ceo'): Approval {
    if (decidedBy !== 'ceo') throw new Error('Only the CEO can decide approvals.');
    const a = this.get(id);
    if (!a) throw new Error(`Unknown approval ${id}`);
    if (a.status !== 'pending') throw new Error(`Approval ${id} is already ${a.status}`);

    let effect: unknown = null;
    if (decision === 'approved') effect = this.applyEffect(a);

    this.db.prepare('UPDATE approvals SET status = ?, decided_at = ?, decision_note = ? WHERE id = ?').run(decision, now(), note, id);
    this.audit.record('ceo', `approval.${decision}`, id, { kind: a.kind, title: a.title, note, effect });
    this.bus.publish({ type: `approval.${decision}`, actor: 'ceo', employeeId: a.requestedBy, taskId: a.taskId, summary: `CEO ${decision} "${a.title}"`, data: { approvalId: id, kind: a.kind, note } });

    // Resume the task that was waiting on this decision, telling the agent the outcome.
    if (a.taskId) {
      const t = this.tasks.get(a.taskId);
      if (t && t.status === 'waiting_approval' && !this.list('pending').some((p) => p.taskId === a.taskId)) {
        const fb = `${t.feedback ? t.feedback + '\n' : ''}CEO ${decision} your request "${a.title}"${note ? `: ${note}` : '.'}`;
        this.tasks.transition(t.id, 'ready', 'ceo', `"${t.title}" resumes after CEO decision`, { feedback: fb });
      }
    }
    return this.get(id)!;
  }

  private validateHirePayload(p: any): void {
    if (!p || typeof p !== 'object') throw new Error('Hire proposal payload missing');
    const prof = p.profile ?? {};
    if (!isValidId(String(prof.id))) throw new Error('Hire proposal needs a valid id (lowercase letters, digits, hyphens)');
    if (this.registry.get(prof.id)) throw new Error(`Employee id "${prof.id}" is already taken`);
    if (prof.manager !== 'ceo' && !this.registry.get(prof.manager)) throw new Error(`Manager "${prof.manager}" does not exist`);
    if (!this.registry.departments.has(prof.department) && !p.newDepartment) throw new Error(`Department "${prof.department}" does not exist`);
    const v = validateHirePermissions(p.permissions);
    if (!v.ok) throw new Error(`Proposed permissions violate security policy: ${v.problems.join('; ')}`);
  }

  private validatePermissionPayload(p: any): void {
    if (!p?.employeeId || !this.registry.get(p.employeeId)) throw new Error('permission_change needs an existing employeeId');
    const v = validateHirePermissions(p.permissions);
    if (!v.ok) throw new Error(`Requested permissions violate security policy: ${v.problems.join('; ')}`);
  }

  private applyEffect(a: Approval): unknown {
    const p = a.payload as any;
    switch (a.kind) {
      case 'hire': {
        this.validateHirePayload(p);
        if (p.newDepartment) writeDepartment(p.newDepartment as DepartmentDef);
        const spec: EmployeeSpec = {
          profile: { ...p.profile, status: 'active', hiredAt: now(), kpis: p.profile.kpis ?? [], skills: p.profile.skills ?? [], appearance: p.profile.appearance ?? { color: '#64748b', accent: '#e2e8f0' } },
          responsibilities: p.responsibilities ?? [],
          systemPrompt: p.systemPrompt,
          permissions: p.permissions as EmployeePermissions,
        };
        const dir = writeEmployee(spec);
        this.registry.reload();
        this.registry.exportOrgChart();
        this.bus.publish({ type: 'employee.hired', actor: 'ceo', employeeId: spec.profile.id, taskId: a.taskId, summary: `${spec.profile.name} joined as ${spec.profile.title}`, data: { department: spec.profile.department } });
        return { created: dir };
      }
      case 'new_department': {
        writeDepartment(p as DepartmentDef);
        this.registry.reload();
        this.registry.exportOrgChart();
        this.bus.publish({ type: 'department.created', actor: 'ceo', employeeId: null, taskId: a.taskId, summary: `New department: ${p.name}`, data: p });
        return { department: p.id };
      }
      case 'permission_change': {
        this.validatePermissionPayload(p);
        const before = this.registry.require(p.employeeId).permissions;
        updatePermissions(p.employeeId, p.permissions);
        this.registry.reload();
        return { employeeId: p.employeeId, before, after: p.permissions };
      }
      default:
        // email_send, ad_campaign, financial_transaction, external_publish…: the decision is recorded and the
        // requesting agent is told. No external connector executes these yet (see docs/IMPLEMENTATION-PLAN.md).
        return { recorded: true };
    }
  }
}
