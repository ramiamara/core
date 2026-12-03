import fs from 'node:fs';
import type { CompanyActions, RunContext } from './actions.js';
import { composeSystemPrompt, taskPrompt } from './agents/prompt.js';
import type { AgentEvent, AgentProvider, AgentRunResult } from './agents/provider.js';
import type { CompanyConfig } from './config.js';
import { type DB, newId, now } from './db.js';
import type { AuditLog, EventBus } from './events.js';
import { redact } from './events.js';
import type { Messaging } from './messaging.js';
import { companyPath } from './paths.js';
import type { Registry } from './registry.js';
import type { PolicyContext } from './security/policy.js';
import type { TaskStore } from './tasks.js';
import type { Employee, EmployeeState, Task } from './types.js';

const CODE_EXT = /\.(ts|tsx|js|jsx|mjs|cs|csproj|py|go|rs|java|sql|json|ya?ml|sh|html|css|scss|dockerfile)$/i;

/** Maps a real tool call to the visible state of the employee in the office. */
export function stateForTool(name: string, input: any): EmployeeState {
  const n = name.replace('mcp__company__', '');
  if (name === 'Write' || name === 'Edit' || name === 'MultiEdit') return CODE_EXT.test(String(input?.file_path ?? '')) || /dockerfile$/i.test(String(input?.file_path ?? '')) ? 'coding' : 'writing';
  if (name === 'WebSearch' || name === 'WebFetch') return 'researching';
  if (name === 'Bash') return 'coding';
  if (['delegate_task', 'send_message', 'request_revision', 'read_task', 'list_colleagues'].includes(n)) return 'collaborating';
  if (['request_approval', 'request_permission', 'propose_hire', 'propose_department'].includes(n)) return 'waiting_approval';
  return 'working';
}

export class Runtime {
  private running = new Map<string, { controller: AbortController; employeeId: string; taskId: string | null }>();
  private retryAfter = new Map<string, number>();
  private timer: NodeJS.Timeout | null = null;
  private ticking = false;

  constructor(
    private db: DB,
    private bus: EventBus,
    private audit: AuditLog,
    private registry: Registry,
    private tasks: TaskStore,
    private messaging: Messaging,
    private actions: CompanyActions,
    private provider: AgentProvider,
    private config: CompanyConfig,
  ) {}

  // ───────────────────────────── company state ─────────────────────────────

  isHalted(): boolean {
    const r = this.db.prepare("SELECT value FROM company_state WHERE key = 'halted'").get() as { value: string } | undefined;
    return r?.value === 'true';
  }

  /** Emergency stop: aborts every running agent and refuses new runs until the CEO resumes. Persists across restarts. */
  halt(reason: string): number {
    this.db.prepare("INSERT INTO company_state (key, value) VALUES ('halted','true') ON CONFLICT(key) DO UPDATE SET value='true'").run();
    const n = this.running.size;
    for (const r of this.running.values()) r.controller.abort();
    this.audit.record('ceo', 'company.emergency_stop', null, { reason, abortedRuns: n });
    this.bus.publish({ type: 'company.halted', actor: 'ceo', employeeId: null, taskId: null, summary: `EMERGENCY STOP: ${reason} (${n} runs aborted)`, data: { reason } });
    return n;
  }

  resume(): void {
    this.db.prepare("INSERT INTO company_state (key, value) VALUES ('halted','false') ON CONFLICT(key) DO UPDATE SET value='false'").run();
    this.audit.record('ceo', 'company.resumed', null, {});
    this.bus.publish({ type: 'company.resumed', actor: 'ceo', employeeId: null, taskId: null, summary: 'Company operations resumed', data: {} });
    this.kick();
  }

  setState(employeeId: string, state: EmployeeState, detail: string | null, taskId: string | null = null, runId: string | null = null): void {
    this.db
      .prepare(`INSERT INTO employee_runtime (employee_id, state, detail, current_task_id, current_run_id, updated_at) VALUES (?,?,?,?,?,?)
                ON CONFLICT(employee_id) DO UPDATE SET state=excluded.state, detail=excluded.detail, current_task_id=excluded.current_task_id, current_run_id=excluded.current_run_id, updated_at=excluded.updated_at`)
      .run(employeeId, state, detail, taskId, runId, now());
    this.bus.publish({ type: 'employee.state', actor: employeeId, employeeId, taskId, summary: `${employeeId}: ${state}${detail ? ` — ${detail}` : ''}`, data: { state, detail, runId }, persist: false });
  }

  employeeStates(): Record<string, { state: EmployeeState; detail: string | null; currentTaskId: string | null; currentRunId: string | null; updatedAt: string }> {
    const out: Record<string, any> = {};
    for (const r of this.db.prepare('SELECT * FROM employee_runtime').all() as any[]) {
      out[r.employee_id] = { state: r.state, detail: r.detail, currentTaskId: r.current_task_id, currentRunId: r.current_run_id, updatedAt: r.updated_at };
    }
    return out;
  }

  /** Idle state for someone with no run: reflects what they are waiting on, from real task data. */
  private restingState(employeeId: string): EmployeeState {
    const mine = this.tasks.list({ assignee: employeeId, status: ['waiting_approval', 'blocked'], limit: 5 });
    if (mine.some((t) => t.status === 'waiting_approval')) return 'waiting_approval';
    if (mine.some((t) => t.status === 'blocked')) return 'blocked';
    return 'idle';
  }

  refreshRestingStates(): void {
    const busy = new Set([...this.running.values()].map((r) => r.employeeId));
    for (const e of this.registry.active()) if (!busy.has(e.id)) this.setState(e.id, this.restingState(e.id), null);
  }

  // ───────────────────────────── scheduler loop ─────────────────────────────

  start(intervalMs = 1000): void {
    const recovered = this.tasks.recoverInterrupted();
    this.db.prepare("UPDATE runs SET status='aborted', error='Interrupted by restart', ended_at=? WHERE status='running'").run(now());
    if (recovered) this.bus.publish({ type: 'company.recovered', actor: 'system', employeeId: null, taskId: null, summary: `${recovered} interrupted task(s) re-queued after restart`, data: {} });
    this.refreshRestingStates();
    this.bus.on('event', (e) => {
      if (['task.created', 'task.ready', 'approval.approved', 'approval.rejected'].includes(e.type)) this.kick();
    });
    this.timer = setInterval(() => this.kick(), intervalMs);
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    for (const r of this.running.values()) r.controller.abort();
  }

  kick(): void {
    if (this.ticking) return;
    this.ticking = true;
    try {
      this.tasks.refreshDependencies();
      if (this.isHalted()) return;
      while (this.running.size < this.config.runtime.maxConcurrentAgents) {
        const busy = new Set([...this.running.values()].map((r) => r.employeeId));
        for (const [id, at] of this.retryAfter) if (at > Date.now()) { const t = this.tasks.get(id); if (t) busy.add(t.assignee); }
        const next = this.tasks.nextReady(busy);
        if (!next) break;
        const emp = this.registry.get(next.assignee);
        if (!emp || emp.status !== 'active') {
          this.tasks.transition(next.id, 'blocked', 'system', `"${next.title}" is blocked: ${next.assignee} is not an active employee`, { failureReason: 'Assignee not active' });
          continue;
        }
        this.executeTask(next, emp).catch((err) => {
          const msg = err instanceof Error ? err.message : String(err);
          this.audit.record('system', 'runtime.error', next.id, { error: msg });
          const cur = this.tasks.get(next.id);
          if (cur?.status === 'in_progress') this.tasks.transition(next.id, 'failed', 'system', `"${next.title}" failed: internal error`, { failureReason: `Internal error: ${msg}` });
          this.setState(emp.id, 'idle', null);
        });
      }
    } finally {
      this.ticking = false;
    }
  }

  /** Resolves when nothing is running and no task is ready (tests and scripted scenarios). */
  async idle(timeoutMs = 600_000): Promise<void> {
    const start = Date.now();
    while (Date.now() - start < timeoutMs) {
      this.kick();
      const ready = this.tasks.list({ status: ['ready'] }).filter((t) => !(this.retryAfter.get(t.id)! > Date.now()));
      if (this.running.size === 0 && (ready.length === 0 || this.isHalted())) return;
      await new Promise((r) => setTimeout(r, 50));
    }
    throw new Error('Runtime did not become idle in time');
  }

  // ───────────────────────────── agent runs ─────────────────────────────

  private policyFor(e: Employee, task: Task | null): PolicyContext {
    return { employee: e, taskId: task?.id ?? null, projectId: task?.projectId ?? null, relatedTaskIds: this.tasks.relatedTaskIds(e.id, task?.id ?? null) };
  }

  private async runAgent(opts: { employee: Employee; kind: 'task' | 'chat'; task: Task | null; channelId: string | null; prompt: string; resume: string | null; ceoMessage?: string }): Promise<{ result: AgentRunResult; ctx: RunContext; runId: string }> {
    const { employee: e, task } = opts;
    const runId = newId('run');
    const controller = new AbortController();
    const ctx: RunContext = { runId, employeeId: e.id, taskId: task?.id ?? null, channelId: opts.channelId, ceoMessage: opts.ceoMessage, outcome: null, delegated: [], approvalsRequested: [], revisionsRequested: [] };
    const policy = this.policyFor(e, task);
    const model = e.model ?? this.config.runtime.defaultModel;
    this.running.set(runId, { controller, employeeId: e.id, taskId: task?.id ?? null });
    this.db.prepare('INSERT INTO runs (id, kind, employee_id, task_id, channel_id, provider, model, status, started_at) VALUES (?,?,?,?,?,?,?,?,?)')
      .run(runId, opts.kind, e.id, task?.id ?? null, opts.channelId, this.provider.name, model, 'running', now());
    const insertEvent = this.db.prepare('INSERT INTO run_events (run_id, ts, type, data) VALUES (?,?,?,?)');
    this.setState(e.id, 'thinking', task ? task.title : 'Conversation', task?.id ?? null, runId);
    this.bus.publish({ type: 'run.started', actor: e.id, employeeId: e.id, taskId: task?.id ?? null, summary: `${e.name} began a Claude run (${model}) ${task ? `for "${task.title}"` : 'to reply in a conversation'}`, data: { runId, kind: opts.kind, model } });

    const onEvent = (ev: AgentEvent) => {
      insertEvent.run(runId, now(), ev.type, JSON.stringify(redact(ev)));
      if (ev.type === 'tool_call') {
        const input = ev.input as any;
        const state = stateForTool(ev.name, input);
        // The colleague this call involves (delegation, direct message, revision request), for the office view.
        const target = input?.assignee
          ?? (typeof input?.to === 'string' && !input.to.includes(':') && input.to !== 'ceo' ? input.to : undefined)
          ?? (ev.name === 'mcp__company__request_revision' && typeof input?.taskId === 'string' ? this.tasks.get(input.taskId)?.assignee : undefined);
        const detail = `${ev.name.replace('mcp__company__', '')}${input?.file_path ? ` ${String(input.file_path).split('/').slice(-2).join('/')}` : input?.query ? ` "${String(input.query).slice(0, 60)}"` : ''}`;
        this.setState(e.id, state, detail, task?.id ?? null, runId);
        this.bus.publish({ type: 'run.tool_call', actor: e.id, employeeId: e.id, taskId: task?.id ?? null, summary: `${e.name}: ${detail}`, data: { runId, tool: ev.name, withEmployee: target }, persist: false });
      } else if (ev.type === 'text') {
        this.setState(e.id, 'thinking', task ? task.title : 'Conversation', task?.id ?? null, runId);
      } else if (ev.type === 'policy_denied') {
        this.bus.publish({ type: 'security.denied', actor: e.id, employeeId: e.id, taskId: task?.id ?? null, summary: `Blocked ${e.name} → ${ev.name}: ${ev.reason}`, data: { runId, tool: ev.name } });
        this.audit.record('policy-engine', 'tool.denied', e.id, { runId, tool: ev.name, reason: ev.reason });
      } else if (ev.type === 'session' && task) {
        this.tasks.update(task.id, { sessionId: ev.sessionId });
      }
    };

    let result: AgentRunResult;
    try {
      result = await this.provider.run({
        employee: e, systemPrompt: composeSystemPrompt(this.registry, policy), prompt: opts.prompt, resumeSessionId: opts.resume, model, ctx, policy,
        actions: this.actions, abort: controller, maxTurns: this.config.runtime.maxTurnsPerRun, maxBudgetUsd: this.config.runtime.maxBudgetUsdPerRun, onEvent,
      });
    } catch (err) {
      result = { status: 'failed', sessionId: null, finalText: '', error: err instanceof Error ? err.message : String(err) };
    } finally {
      this.running.delete(runId);
    }
    this.db.prepare('UPDATE runs SET status=?, error=?, cost_usd=?, turns=?, session_id=?, ended_at=? WHERE id=?')
      .run(result.status, result.error ?? null, result.costUsd ?? null, result.turns ?? null, result.sessionId, now(), runId);
    this.bus.publish({
      type: `run.${result.status}`, actor: e.id, employeeId: e.id, taskId: task?.id ?? null,
      summary: `${e.name} ${result.status === 'succeeded' ? 'finished' : result.status} a run${result.error ? `: ${result.error}` : ''}`,
      data: { runId, costUsd: result.costUsd, turns: result.turns },
    });
    fs.mkdirSync(companyPath('employees', e.id, 'history'), { recursive: true });
    fs.appendFileSync(companyPath('employees', e.id, 'history', 'runs.jsonl'), JSON.stringify({ runId, ts: now(), kind: opts.kind, taskId: task?.id ?? null, title: task?.title ?? null, status: result.status, outcome: ctx.outcome, costUsd: result.costUsd ?? null, error: result.error ?? null }) + '\n');
    return { result, ctx, runId };
  }

  private async executeTask(task: Task, e: Employee): Promise<void> {
    const t = this.tasks.transition(task.id, 'in_progress', e.id, `${e.name} started "${task.title}"`, { attempts: task.attempts + 1 });
    const inbox = this.messaging.unreadFor(e.id);
    const prompt = taskPrompt(t, { parent: t.parentId ? this.tasks.get(t.parentId) : null, children: this.tasks.children(t.id), inbox, resumed: !!t.sessionId });
    const { result, ctx } = await this.runAgent({ employee: e, kind: 'task', task: t, channelId: null, prompt, resume: t.sessionId });
    if (result.status === 'succeeded' || result.status === 'failed') this.messaging.markRead(e.id, inbox.map((m) => m.id));
    this.settle(t.id, result, ctx);
    this.setState(e.id, this.restingState(e.id), null);
    this.kick();
  }

  /** Decide the task's next status from what actually happened during the run. Never infers success. */
  private settle(taskId: string, result: AgentRunResult, ctx: RunContext): void {
    const t = this.tasks.get(taskId)!;
    if (t.status !== 'in_progress') return; // complete/fail/block already transitioned it
    if (result.status === 'aborted') {
      this.tasks.transition(t.id, 'ready', 'system', `"${t.title}" was stopped and will resume when operations continue`, { feedback: `${t.feedback ?? ''}\nYour previous run was interrupted.`.trim() });
      return;
    }
    const pendingApprovals = ctx.approvalsRequested.length > 0;
    if (pendingApprovals) {
      this.tasks.transition(t.id, 'waiting_approval', t.assignee, `"${t.title}" is waiting for a CEO decision`, { feedback: null });
      return;
    }
    if (ctx.delegated.length || ctx.revisionsRequested.length) {
      this.tasks.transition(t.id, 'waiting_children', t.assignee, `"${t.title}" waits on delegated work`, { feedback: null });
      this.tasks.refreshDependencies();
      return;
    }
    const reason = result.status === 'failed'
      ? `Execution error: ${result.error}`
      : 'The run ended without complete_task, fail_task, block_task or delegation.';
    if (t.attempts < t.maxAttempts) {
      this.retryAfter.set(t.id, Date.now() + this.config.runtime.retryBackoffSeconds * 1000 * t.attempts);
      this.tasks.transition(t.id, 'ready', 'system', `"${t.title}" will be retried (${t.attempts}/${t.maxAttempts}): ${reason}`, {
        feedback: `${reason} Finish the task and report it with the company tools.`, failureReason: reason,
      });
    } else {
      this.tasks.transition(t.id, 'failed', 'system', `"${t.title}" failed after ${t.attempts} attempts: ${reason}`, { failureReason: reason });
    }
  }

  // ───────────────────────────── conversations ─────────────────────────────

  /** Which agent answers a message the CEO posts in a channel. */
  responderFor(channelId: string): string | null {
    if (channelId.startsWith('dm:')) return channelId.slice(3).split(':').find((m) => m !== 'ceo') ?? null;
    if (channelId.startsWith('dept:')) return this.registry.departments.get(channelId.slice(5))?.manager ?? null;
    if (channelId === 'company') return this.registry.active().find((e) => e.manager === 'ceo')?.id ?? null;
    return null;
  }

  /** CEO → employee conversation turn. Runs the real agent in a persistent per-channel session. */
  async chat(channelId: string, text: string): Promise<{ reply: string; runId: string; status: string }> {
    if (this.isHalted()) throw new Error('Company is halted (emergency stop). Resume operations first.');
    const responderId = this.responderFor(channelId);
    const e = responderId ? this.registry.get(responderId) : undefined;
    if (!e) throw new Error(`No one answers in ${channelId}`);
    this.messaging.post(channelId, 'ceo', text);
    const row = this.db.prepare('SELECT session_id FROM conversation_sessions WHERE employee_id = ? AND channel_id = ?').get(e.id, channelId) as { session_id: string } | undefined;
    const inbox = this.messaging.unreadFor(e.id).filter((m) => m.channelId !== channelId);
    const prompt = `${channelId === 'company' ? '[Company-wide channel] ' : channelId.startsWith('dept:') ? `[${channelId} channel] ` : ''}The CEO says:\n\n${text}${
      inbox.length ? `\n\n(Unread messages from colleagues:\n${inbox.map((m) => `- [${m.channelId}] ${m.sender}: ${m.text}`).join('\n')})` : ''
    }\n\nReply to the CEO directly. If this needs real work (research, documents, code, delegation), register it with open_task — work is tracked as tasks, never done silently in chat.`;
    const { result, runId } = await this.runAgent({ employee: e, kind: 'chat', task: null, channelId, prompt, resume: row?.session_id ?? null, ceoMessage: text });
    if (result.sessionId) {
      this.db.prepare(`INSERT INTO conversation_sessions (employee_id, channel_id, session_id, updated_at) VALUES (?,?,?,?)
                       ON CONFLICT(employee_id, channel_id) DO UPDATE SET session_id=excluded.session_id, updated_at=excluded.updated_at`).run(e.id, channelId, result.sessionId, now());
    }
    this.messaging.markRead(e.id, inbox.map((m) => m.id));
    const reply = result.status === 'succeeded' ? result.finalText : `⚠️ ${e.name} could not answer: ${result.error ?? result.status}`;
    this.messaging.post(channelId, e.id, reply, runId);
    this.setState(e.id, this.restingState(e.id), null);
    this.kick();
    return { reply, runId, status: result.status };
  }

  runningRuns() {
    return [...this.running.entries()].map(([runId, r]) => ({ runId, employeeId: r.employeeId, taskId: r.taskId }));
  }
}
