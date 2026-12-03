import { EventEmitter } from 'node:events';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import { type DB, now } from './db.js';
import { companyPath } from './paths.js';
import type { CompanyEvent } from './types.js';

/** Patterns that look like credentials. Anything matching is masked before it is stored, logged or broadcast. */
const SECRET_PATTERNS: RegExp[] = [
  /sk-ant-[A-Za-z0-9_\-]{10,}/g,
  /sk-[A-Za-z0-9]{20,}/g,
  /AKIA[0-9A-Z]{16}/g,
  /gh[pousr]_[A-Za-z0-9]{20,}/g,
  /xox[abpr]-[A-Za-z0-9-]{10,}/g,
  /(?<=bearer\s)[A-Za-z0-9._\-]{16,}/gi,
  /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g,
];

export function redact<T>(value: T): T {
  if (typeof value === 'string') {
    let s: string = value;
    for (const p of SECRET_PATTERNS) s = s.replace(p, '[REDACTED]');
    return s as T;
  }
  if (Array.isArray(value)) return value.map(redact) as T;
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) {
      out[k] = /secret|token|password|api[_-]?key|credential/i.test(k) && typeof v === 'string' ? '[REDACTED]' : redact(v);
    }
    return out as T;
  }
  return value;
}

/**
 * Company-wide event bus. Every event is persisted (activity feed) and pushed to
 * WebSocket clients. The 3D office state is driven only by these events.
 */
export class EventBus extends EventEmitter {
  constructor(private db: DB) {
    super();
    this.setMaxListeners(100);
  }

  publish(e: Omit<CompanyEvent, 'id' | 'ts'> & { persist?: boolean }): CompanyEvent {
    const ts = now();
    const data = redact(e.data ?? {});
    const summary = redact(e.summary);
    let id = 0;
    if (e.persist !== false) {
      id = Number(
        this.db
          .prepare('INSERT INTO events (ts, type, actor, employee_id, task_id, summary, data) VALUES (?,?,?,?,?,?,?)')
          .run(ts, e.type, e.actor, e.employeeId, e.taskId, summary, JSON.stringify(data)).lastInsertRowid,
      );
    }
    const event: CompanyEvent = { id, ts, type: e.type, actor: e.actor, employeeId: e.employeeId, taskId: e.taskId, summary, data };
    this.emit('event', event);
    return event;
  }

  recent(limit = 100, beforeId?: number): CompanyEvent[] {
    const rows = this.db
      .prepare(`SELECT * FROM events ${beforeId ? 'WHERE id < ?' : ''} ORDER BY id DESC LIMIT ?`)
      .all(...(beforeId ? [beforeId, limit] : [limit])) as any[];
    return rows.map((r) => ({
      id: r.id, ts: r.ts, type: r.type, actor: r.actor, employeeId: r.employee_id, taskId: r.task_id, summary: r.summary, data: JSON.parse(r.data),
    }));
  }
}

/** Immutable, hash-chained audit trail. Also mirrored to audit-logs/YYYY-MM-DD.jsonl. */
export class AuditLog {
  constructor(private db: DB, private mirrorToFiles = true) {}

  record(actor: string, action: string, target: string | null, details: unknown): void {
    const ts = now();
    const safe = JSON.stringify(redact(details ?? {}));
    this.db.transaction(() => {
      const prev = this.db.prepare('SELECT hash FROM audit_log ORDER BY seq DESC LIMIT 1').get() as { hash: string } | undefined;
      const prevHash = prev?.hash ?? 'GENESIS';
      const hash = createHash('sha256').update([prevHash, ts, actor, action, target ?? '', safe].join('␟')).digest('hex');
      this.db
        .prepare('INSERT INTO audit_log (ts, actor, action, target, details, prev_hash, hash) VALUES (?,?,?,?,?,?,?)')
        .run(ts, actor, action, target, safe, prevHash, hash);
      if (this.mirrorToFiles) {
        const dir = companyPath('audit-logs');
        fs.mkdirSync(dir, { recursive: true });
        fs.appendFileSync(`${dir}/${ts.slice(0, 10)}.jsonl`, JSON.stringify({ ts, actor, action, target, details: JSON.parse(safe), hash }) + '\n');
      }
    })();
  }

  /** Recompute the chain; returns the first broken sequence number, or null when intact. */
  verify(): { ok: boolean; brokenAt: number | null; entries: number } {
    const rows = this.db.prepare('SELECT * FROM audit_log ORDER BY seq').all() as any[];
    let prev = 'GENESIS';
    for (const r of rows) {
      const h = createHash('sha256').update([prev, r.ts, r.actor, r.action, r.target ?? '', r.details].join('␟')).digest('hex');
      if (r.prev_hash !== prev || r.hash !== h) return { ok: false, brokenAt: r.seq, entries: rows.length };
      prev = r.hash;
    }
    return { ok: true, brokenAt: null, entries: rows.length };
  }

  list(limit = 200): any[] {
    return (this.db.prepare('SELECT * FROM audit_log ORDER BY seq DESC LIMIT ?').all(limit) as any[]).map((r) => ({ ...r, details: JSON.parse(r.details) }));
  }
}
