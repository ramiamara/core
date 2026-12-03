import fs from 'node:fs';
import { type DB, newId, now } from './db.js';
import type { EventBus } from './events.js';
import { companyPath } from './paths.js';
import type { Priority, Task, TaskStatus } from './types.js';

const TERMINAL: TaskStatus[] = ['done', 'failed', 'cancelled'];
const PRIORITY_ORDER = `CASE priority WHEN 'urgent' THEN 0 WHEN 'high' THEN 1 WHEN 'normal' THEN 2 ELSE 3 END`;

function rowToTask(r: any): Task {
  return {
    id: r.id, projectId: r.project_id, parentId: r.parent_id, title: r.title, description: r.description,
    expectedDeliverable: r.expected_deliverable, assignee: r.assignee, createdBy: r.created_by, status: r.status,
    priority: r.priority, dueAt: r.due_at, attempts: r.attempts, maxAttempts: r.max_attempts, progress: r.progress,
    resultSummary: r.result_summary, failureReason: r.failure_reason, deliverables: JSON.parse(r.deliverables),
    feedback: r.feedback, sessionId: r.session_id, createdAt: r.created_at, updatedAt: r.updated_at, completedAt: r.completed_at,
  };
}

export interface NewTask {
  title: string;
  description: string;
  expectedDeliverable?: string;
  assignee: string;
  createdBy: string;
  parentId?: string | null;
  projectId?: string | null;
  priority?: Priority;
  dueAt?: string | null;
  dependsOn?: string[];
  maxAttempts?: number;
}

export class TaskStore {
  /** Display-name resolver for event summaries (set by Company; ids are kept in event data). */
  nameOf: (id: string) => string = (id) => id;

  constructor(private db: DB, private bus: EventBus) {}

  create(t: NewTask): Task {
    const id = newId('task');
    const ts = now();
    const parent = t.parentId ? this.get(t.parentId) : null;
    const projectId = t.projectId ?? parent?.projectId ?? null;
    const deps = (t.dependsOn ?? []).filter((d) => this.get(d));
    this.db.transaction(() => {
      this.db
        .prepare(`INSERT INTO tasks (id, project_id, parent_id, title, description, expected_deliverable, assignee, created_by, status, priority, due_at, max_attempts, created_at, updated_at)
                  VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
        .run(id, projectId, t.parentId ?? null, t.title, t.description, t.expectedDeliverable ?? '', t.assignee, t.createdBy,
          deps.length ? 'pending' : 'ready', t.priority ?? 'normal', t.dueAt ?? null, t.maxAttempts ?? 3, ts, ts);
      for (const d of deps) this.db.prepare('INSERT INTO task_deps (task_id, depends_on) VALUES (?,?)').run(id, d);
    })();
    fs.mkdirSync(companyPath('deliverables', id), { recursive: true });
    const task = this.get(id)!;
    this.bus.publish({
      type: 'task.created', actor: t.createdBy, employeeId: t.assignee, taskId: id,
      summary: `${this.nameOf(t.createdBy)} assigned "${t.title}" to ${this.nameOf(t.assignee)}`, data: { parentId: task.parentId, projectId, priority: task.priority, dependsOn: deps },
    });
    this.refreshDependencies();
    return task;
  }

  get(id: string): Task | null {
    const r = this.db.prepare('SELECT * FROM tasks WHERE id = ?').get(id);
    return r ? rowToTask(r) : null;
  }

  list(filter: { assignee?: string; status?: TaskStatus[]; projectId?: string; parentId?: string | null; limit?: number } = {}): Task[] {
    const where: string[] = [];
    const args: unknown[] = [];
    if (filter.assignee) { where.push('assignee = ?'); args.push(filter.assignee); }
    if (filter.projectId) { where.push('project_id = ?'); args.push(filter.projectId); }
    if (filter.parentId !== undefined) { where.push(filter.parentId === null ? 'parent_id IS NULL' : 'parent_id = ?'); if (filter.parentId) args.push(filter.parentId); }
    if (filter.status?.length) { where.push(`status IN (${filter.status.map(() => '?').join(',')})`); args.push(...filter.status); }
    const sql = `SELECT * FROM tasks ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY created_at DESC LIMIT ?`;
    return (this.db.prepare(sql).all(...args, filter.limit ?? 500) as any[]).map(rowToTask);
  }

  children(id: string): Task[] {
    return (this.db.prepare('SELECT * FROM tasks WHERE parent_id = ? ORDER BY created_at').all(id) as any[]).map(rowToTask);
  }

  dependencies(id: string): string[] {
    return (this.db.prepare('SELECT depends_on FROM task_deps WHERE task_id = ?').all(id) as any[]).map((r) => r.depends_on);
  }

  /** Tasks whose deliverables an employee may read: its own, its direct children and its parent. */
  relatedTaskIds(employeeId: string, taskId: string | null): string[] {
    const ids = new Set<string>();
    for (const t of this.list({ assignee: employeeId, limit: 200 })) {
      ids.add(t.id);
      for (const c of this.children(t.id)) ids.add(c.id);
    }
    if (taskId) {
      const t = this.get(taskId);
      if (t?.parentId) ids.add(t.parentId);
      for (const d of this.dependencies(taskId)) ids.add(d);
    }
    return [...ids];
  }

  update(id: string, patch: Partial<{ status: TaskStatus; progress: number; resultSummary: string | null; failureReason: string | null; deliverables: string[]; feedback: string | null; sessionId: string | null; attempts: number }>): Task {
    const map: Record<string, string> = {
      status: 'status', progress: 'progress', resultSummary: 'result_summary', failureReason: 'failure_reason',
      deliverables: 'deliverables', feedback: 'feedback', sessionId: 'session_id', attempts: 'attempts',
    };
    const sets: string[] = [];
    const args: unknown[] = [];
    for (const [k, v] of Object.entries(patch)) {
      if (v === undefined) continue;
      sets.push(`${map[k]} = ?`);
      args.push(k === 'deliverables' ? JSON.stringify(v) : v);
    }
    if (patch.status && TERMINAL.includes(patch.status)) sets.push(`completed_at = '${now()}'`);
    sets.push('updated_at = ?');
    args.push(now());
    this.db.prepare(`UPDATE tasks SET ${sets.join(', ')} WHERE id = ?`).run(...args, id);
    return this.get(id)!;
  }

  transition(id: string, status: TaskStatus, actor: string, summary: string, extra: Parameters<TaskStore['update']>[1] = {}): Task {
    const before = this.get(id);
    if (!before) throw new Error(`Unknown task ${id}`);
    const t = this.update(id, { ...extra, status });
    const parentAssignee = t.parentId ? this.get(t.parentId)?.assignee ?? null : null;
    this.bus.publish({ type: `task.${status}`, actor, employeeId: t.assignee, taskId: id, summary, data: { from: before.status, to: status, parentId: t.parentId, parentAssignee } });
    if (TERMINAL.includes(status) || status === 'review') this.refreshDependencies();
    return t;
  }

  /**
   * Moves tasks forward when what they wait on has finished:
   * pending → ready when all dependencies are done; waiting_children → ready when every child is terminal.
   */
  refreshDependencies(): void {
    const pending = this.list({ status: ['pending'] });
    for (const t of pending) {
      const deps = this.dependencies(t.id).map((d) => this.get(d));
      if (deps.some((d) => d && (d.status === 'failed' || d.status === 'cancelled'))) {
        this.transition(t.id, 'blocked', 'system', `"${t.title}" is blocked: a dependency failed`, { failureReason: 'A dependency failed or was cancelled.' });
      } else if (deps.every((d) => !d || d.status === 'done')) {
        this.transition(t.id, 'ready', 'system', `"${t.title}" is ready: dependencies complete`);
      }
    }
    for (const t of this.list({ status: ['waiting_children'] })) {
      const kids = this.children(t.id);
      if (kids.every((k) => TERMINAL.includes(k.status))) {
        this.transition(t.id, 'ready', 'system', `Delegated work for "${t.title}" finished; back to ${t.assignee} for review`);
      }
    }
  }

  /** Next ready task for an idle employee, highest priority first. */
  nextReady(busyEmployees: Set<string>): Task | null {
    const rows = this.db.prepare(`SELECT * FROM tasks WHERE status = 'ready' ORDER BY ${PRIORITY_ORDER}, created_at`).all() as any[];
    for (const r of rows) if (!busyEmployees.has(r.assignee)) return rowToTask(r);
    return null;
  }

  /** After a crash or restart nothing is executing: put interrupted work back in the queue. */
  recoverInterrupted(): number {
    const stuck = this.list({ status: ['in_progress'] });
    for (const t of stuck) this.transition(t.id, 'ready', 'system', `"${t.title}" was interrupted (restart) and is queued again`);
    return stuck.length;
  }

  stats() {
    const rows = this.db.prepare('SELECT status, COUNT(*) n FROM tasks GROUP BY status').all() as any[];
    const by: Record<string, number> = {};
    for (const r of rows) by[r.status] = r.n;
    const overdue = (this.db.prepare(`SELECT COUNT(*) n FROM tasks WHERE due_at IS NOT NULL AND due_at < ? AND status NOT IN ('done','failed','cancelled')`).get(now()) as any).n;
    return { byStatus: by, overdue };
  }
}
