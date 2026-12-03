import { type DB, now } from './db.js';
import type { EventBus } from './events.js';
import { redact } from './events.js';
import type { Registry } from './registry.js';

export interface Message {
  id: number;
  channelId: string;
  sender: string;
  text: string;
  runId: string | null;
  ts: string;
}

const toMsg = (r: any): Message => ({ id: r.id, channelId: r.channel_id, sender: r.sender, text: r.text, runId: r.run_id, ts: r.ts });

export function dmChannelId(a: string, b: string): string {
  return `dm:${[a, b].sort().join(':')}`;
}

/** Persistent, searchable company communications: DMs, department channels, company-wide channel, meetings. */
export class Messaging {
  constructor(private db: DB, private bus: EventBus, private registry: Registry) {}

  ensureChannel(id: string, kind: 'dm' | 'department' | 'company' | 'meeting', name: string, members: string[] = []): void {
    this.db
      .prepare('INSERT INTO channels (id, kind, name, members, created_at) VALUES (?,?,?,?,?) ON CONFLICT(id) DO NOTHING')
      .run(id, kind, name, JSON.stringify(members), now());
  }

  /** Creates the company and department channels for the current org. */
  syncStructuralChannels(): void {
    this.ensureChannel('company', 'company', 'Company-wide');
    for (const d of this.registry.departments.values()) this.ensureChannel(`dept:${d.id}`, 'department', d.name);
  }

  channels(): any[] {
    return (this.db.prepare('SELECT * FROM channels ORDER BY kind, name').all() as any[]).map((c) => ({ ...c, members: JSON.parse(c.members) }));
  }

  channel(id: string): any | null {
    const c = this.db.prepare('SELECT * FROM channels WHERE id = ?').get(id) as any;
    return c ? { ...c, members: JSON.parse(c.members) } : null;
  }

  /** Members who can read a channel. */
  membersOf(channelId: string): string[] {
    if (channelId === 'company') return ['ceo', ...this.registry.active().map((e) => e.id)];
    if (channelId.startsWith('dept:')) {
      const d = channelId.slice(5);
      return ['ceo', ...this.registry.active().filter((e) => e.department === d).map((e) => e.id)];
    }
    if (channelId.startsWith('dm:')) return channelId.slice(3).split(':');
    return ['ceo', ...(this.channel(channelId)?.members ?? [])];
  }

  post(channelId: string, sender: string, text: string, runId: string | null = null): Message {
    const ch = this.channel(channelId);
    if (!ch) {
      if (channelId.startsWith('dm:')) this.ensureChannel(channelId, 'dm', channelId.slice(3).replace(':', ' ↔ '), channelId.slice(3).split(':'));
      else throw new Error(`Unknown channel ${channelId}`);
    }
    const safe = redact(text);
    const ts = now();
    const id = Number(
      this.db.prepare('INSERT INTO messages (channel_id, sender, text, run_id, read_by, ts) VALUES (?,?,?,?,?,?)').run(channelId, sender, safe, runId, JSON.stringify([sender]), ts).lastInsertRowid,
    );
    const msg: Message = { id, channelId, sender, text: safe, runId, ts };
    this.bus.publish({ type: 'message.posted', actor: sender, employeeId: sender === 'ceo' ? null : sender, taskId: null, summary: `${sender} → ${channelId}`, data: msg, persist: false });
    return msg;
  }

  history(channelId: string, limit = 100, beforeId?: number): Message[] {
    const rows = this.db
      .prepare(`SELECT * FROM messages WHERE channel_id = ? ${beforeId ? 'AND id < ?' : ''} ORDER BY id DESC LIMIT ?`)
      .all(...(beforeId ? [channelId, beforeId, limit] : [channelId, limit])) as any[];
    return rows.map(toMsg).reverse();
  }

  search(q: string, limit = 50): Message[] {
    const fts = q.replace(/["*^:()]/g, ' ').trim().split(/\s+/).filter(Boolean).map((w) => `"${w}"`).join(' ');
    if (!fts) return [];
    return (this.db.prepare('SELECT m.* FROM messages_fts f JOIN messages m ON m.id = f.rowid WHERE messages_fts MATCH ? ORDER BY m.id DESC LIMIT ?').all(fts, limit) as any[]).map(toMsg);
  }

  /** Unread messages addressed to an employee by colleagues (DMs, their department, company-wide). */
  unreadFor(employeeId: string, limit = 30): Message[] {
    const e = this.registry.get(employeeId);
    if (!e) return [];
    const rows = this.db
      .prepare(`SELECT * FROM messages WHERE (channel_id LIKE ? OR channel_id LIKE ? OR channel_id = ? OR channel_id = 'company')
                AND sender != ? AND NOT EXISTS (SELECT 1 FROM json_each(read_by) WHERE value = ?) ORDER BY id DESC LIMIT ?`)
      .all(`dm:${employeeId}:%`, `dm:%:${employeeId}`, `dept:${e.department}`, employeeId, employeeId, limit) as any[];
    return rows.map(toMsg).reverse();
  }

  markRead(employeeId: string, ids: number[]): void {
    const stmt = this.db.prepare(`UPDATE messages SET read_by = json_insert(read_by, '$[#]', ?) WHERE id = ? AND NOT EXISTS (SELECT 1 FROM json_each(read_by) WHERE value = ?)`);
    this.db.transaction(() => ids.forEach((id) => stmt.run(employeeId, id, employeeId)))();
  }
}
