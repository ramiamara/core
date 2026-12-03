import { CompanyActions } from './actions.js';
import { ClaudeAgentSdkProvider } from './agents/claude.js';
import type { AgentProvider } from './agents/provider.js';
import { Approvals } from './approvals.js';
import { type CompanyConfig, loadConfig } from './config.js';
import { type DB, openDatabase } from './db.js';
import { AuditLog, EventBus } from './events.js';
import { Messaging } from './messaging.js';
import { Registry } from './registry.js';
import { Runtime } from './runtime.js';
import { TaskStore } from './tasks.js';

/** The whole company, wired together. One instance per company workspace. */
export class Company {
  readonly db: DB;
  readonly config: CompanyConfig;
  readonly bus: EventBus;
  readonly audit: AuditLog;
  readonly registry: Registry;
  readonly tasks: TaskStore;
  readonly messaging: Messaging;
  readonly approvals: Approvals;
  readonly actions: CompanyActions;
  readonly runtime: Runtime;

  constructor(opts: { dbFile?: string; provider?: AgentProvider; config?: CompanyConfig } = {}) {
    this.config = opts.config ?? loadConfig();
    this.db = openDatabase(opts.dbFile);
    this.bus = new EventBus(this.db);
    this.audit = new AuditLog(this.db);
    this.registry = new Registry();
    this.registry.reload();
    this.tasks = new TaskStore(this.db, this.bus);
    this.tasks.nameOf = (id) => (id === 'ceo' ? 'CEO' : this.registry.get(id)?.name ?? id);
    this.messaging = new Messaging(this.db, this.bus, this.registry);
    this.messaging.syncStructuralChannels();
    this.approvals = new Approvals(this.db, this.bus, this.audit, this.registry, this.tasks);
    this.actions = new CompanyActions(this.db, this.bus, this.audit, this.registry, this.tasks, this.messaging, this.approvals);
    this.runtime = new Runtime(this.db, this.bus, this.audit, this.registry, this.tasks, this.messaging, this.actions, opts.provider ?? new ClaudeAgentSdkProvider(), this.config);
    this.bus.on('event', (e) => {
      if (e.type === 'employee.hired' || e.type === 'department.created') this.messaging.syncStructuralChannels();
    });
  }

  overview() {
    const states = this.runtime.employeeStates();
    const active = this.registry.active();
    const working = active.filter((e) => !['idle', 'offline', 'waiting_approval', 'blocked'].includes(states[e.id]?.state ?? 'idle')).length;
    const cost = this.db.prepare("SELECT COALESCE(SUM(cost_usd),0) total, COUNT(*) runs, SUM(status='succeeded') ok, SUM(status='failed') failed FROM runs").get() as any;
    const projects = (this.db.prepare("SELECT COUNT(*) n FROM projects WHERE status='active'").get() as any).n;
    const t = this.tasks.stats();
    return {
      company: this.config.company.name,
      halted: this.runtime.isHalted(),
      employees: { total: this.registry.employees.size, active: active.length, working, waiting: active.filter((e) => states[e.id]?.state === 'waiting_approval').length, blocked: active.filter((e) => states[e.id]?.state === 'blocked').length },
      tasks: { ...t.byStatus, overdue: t.overdue },
      projects,
      pendingApprovals: this.approvals.list('pending').length,
      runs: { total: cost.runs, succeeded: cost.ok ?? 0, failed: cost.failed ?? 0, aiSpendUsd: Number(cost.total.toFixed(4)) },
      running: this.runtime.runningRuns(),
    };
  }

  /** Per-employee performance, computed only from recorded task and run data. */
  performance() {
    const rows = this.db.prepare(`SELECT assignee, COUNT(*) total, SUM(status='done') done, SUM(status='failed') failed, SUM(status IN ('blocked')) blocked,
      SUM(status='done' AND due_at IS NOT NULL AND completed_at <= due_at) on_time, SUM(due_at IS NOT NULL AND status='done') with_deadline FROM tasks GROUP BY assignee`).all() as any[];
    const runs = this.db.prepare(`SELECT employee_id, COUNT(*) n, COALESCE(SUM(cost_usd),0) cost FROM runs GROUP BY employee_id`).all() as any[];
    const runMap = new Map(runs.map((r) => [r.employee_id, r]));
    return this.registry.active().map((e) => {
      const r = rows.find((x) => x.assignee === e.id) ?? { total: 0, done: 0, failed: 0, blocked: 0, on_time: 0, with_deadline: 0 };
      const finished = (r.done ?? 0) + (r.failed ?? 0);
      return {
        employeeId: e.id, department: e.department, tasksTotal: r.total, done: r.done ?? 0, failed: r.failed ?? 0, blocked: r.blocked ?? 0,
        successRate: finished ? (r.done ?? 0) / finished : null,
        onTimeRate: r.with_deadline ? (r.on_time ?? 0) / r.with_deadline : null,
        runs: runMap.get(e.id)?.n ?? 0, aiSpendUsd: Number((runMap.get(e.id)?.cost ?? 0).toFixed(4)),
      };
    });
  }

  close() {
    this.runtime.stop();
    this.db.close();
  }
}
