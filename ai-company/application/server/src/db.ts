import Database from 'better-sqlite3';
import fs from 'node:fs';
import path from 'node:path';
import { companyPath } from './paths.js';

export type DB = Database.Database;

const MIGRATIONS: string[] = [
  /* 1: core schema */ `
  CREATE TABLE company_state (key TEXT PRIMARY KEY, value TEXT NOT NULL);

  CREATE TABLE employee_runtime (
    employee_id TEXT PRIMARY KEY,
    state TEXT NOT NULL DEFAULT 'idle',
    detail TEXT,
    current_task_id TEXT,
    current_run_id TEXT,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE projects (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    owner TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'active',
    created_at TEXT NOT NULL
  );

  CREATE TABLE tasks (
    id TEXT PRIMARY KEY,
    project_id TEXT REFERENCES projects(id),
    parent_id TEXT REFERENCES tasks(id),
    title TEXT NOT NULL,
    description TEXT NOT NULL,
    expected_deliverable TEXT NOT NULL DEFAULT '',
    assignee TEXT NOT NULL,
    created_by TEXT NOT NULL,
    status TEXT NOT NULL,
    priority TEXT NOT NULL DEFAULT 'normal',
    due_at TEXT,
    attempts INTEGER NOT NULL DEFAULT 0,
    max_attempts INTEGER NOT NULL DEFAULT 3,
    progress INTEGER NOT NULL DEFAULT 0,
    result_summary TEXT,
    failure_reason TEXT,
    deliverables TEXT NOT NULL DEFAULT '[]',
    feedback TEXT,
    session_id TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    completed_at TEXT
  );
  CREATE INDEX tasks_status ON tasks(status);
  CREATE INDEX tasks_assignee ON tasks(assignee);
  CREATE INDEX tasks_parent ON tasks(parent_id);

  CREATE TABLE task_deps (
    task_id TEXT NOT NULL REFERENCES tasks(id),
    depends_on TEXT NOT NULL REFERENCES tasks(id),
    PRIMARY KEY (task_id, depends_on)
  );

  CREATE TABLE runs (
    id TEXT PRIMARY KEY,
    kind TEXT NOT NULL,             -- task | chat | meeting
    employee_id TEXT NOT NULL,
    task_id TEXT,
    channel_id TEXT,
    provider TEXT NOT NULL,
    model TEXT,
    session_id TEXT,
    status TEXT NOT NULL,           -- running | succeeded | failed | aborted
    error TEXT,
    cost_usd REAL,
    turns INTEGER,
    started_at TEXT NOT NULL,
    ended_at TEXT
  );
  CREATE INDEX runs_employee ON runs(employee_id);
  CREATE INDEX runs_task ON runs(task_id);

  CREATE TABLE run_events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    run_id TEXT NOT NULL REFERENCES runs(id),
    ts TEXT NOT NULL,
    type TEXT NOT NULL,             -- text | tool_call | tool_result | policy_denied | error
    data TEXT NOT NULL
  );
  CREATE INDEX run_events_run ON run_events(run_id);

  CREATE TABLE approvals (
    id TEXT PRIMARY KEY,
    kind TEXT NOT NULL,
    title TEXT NOT NULL,
    requested_by TEXT NOT NULL,
    task_id TEXT,
    context TEXT NOT NULL,
    consequences TEXT NOT NULL,
    payload TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending',
    security_review TEXT,
    decided_at TEXT,
    decision_note TEXT,
    created_at TEXT NOT NULL
  );

  CREATE TABLE channels (
    id TEXT PRIMARY KEY,
    kind TEXT NOT NULL,             -- dm | department | company | meeting
    name TEXT NOT NULL,
    members TEXT NOT NULL DEFAULT '[]',
    created_at TEXT NOT NULL
  );

  CREATE TABLE messages (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    channel_id TEXT NOT NULL REFERENCES channels(id),
    sender TEXT NOT NULL,
    text TEXT NOT NULL,
    run_id TEXT,
    read_by TEXT NOT NULL DEFAULT '[]',
    ts TEXT NOT NULL
  );
  CREATE INDEX messages_channel ON messages(channel_id, id);
  CREATE VIRTUAL TABLE messages_fts USING fts5(text, content='messages', content_rowid='id');
  CREATE TRIGGER messages_ai AFTER INSERT ON messages BEGIN
    INSERT INTO messages_fts(rowid, text) VALUES (new.id, new.text);
  END;

  -- Persistent conversation sessions: one Claude session per (employee, channel).
  CREATE TABLE conversation_sessions (
    employee_id TEXT NOT NULL,
    channel_id TEXT NOT NULL,
    session_id TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    PRIMARY KEY (employee_id, channel_id)
  );

  CREATE TABLE events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    ts TEXT NOT NULL,
    type TEXT NOT NULL,
    actor TEXT NOT NULL,
    employee_id TEXT,
    task_id TEXT,
    summary TEXT NOT NULL,
    data TEXT NOT NULL DEFAULT '{}'
  );
  CREATE INDEX events_ts ON events(id DESC);

  -- Append-only, hash-chained audit log. UPDATE and DELETE are refused at the database level.
  CREATE TABLE audit_log (
    seq INTEGER PRIMARY KEY AUTOINCREMENT,
    ts TEXT NOT NULL,
    actor TEXT NOT NULL,
    action TEXT NOT NULL,
    target TEXT,
    details TEXT NOT NULL,
    prev_hash TEXT NOT NULL,
    hash TEXT NOT NULL
  );
  CREATE TRIGGER audit_no_update BEFORE UPDATE ON audit_log BEGIN
    SELECT RAISE(ABORT, 'audit_log is append-only');
  END;
  CREATE TRIGGER audit_no_delete BEFORE DELETE ON audit_log BEGIN
    SELECT RAISE(ABORT, 'audit_log is append-only');
  END;
  `,
];

export function openDatabase(file = companyPath('database', 'company.db')): DB {
  if (file !== ':memory:') fs.mkdirSync(path.dirname(file), { recursive: true });
  const db = new Database(file);
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');
  db.exec('CREATE TABLE IF NOT EXISTS schema_version (version INTEGER NOT NULL)');
  const row = db.prepare('SELECT version FROM schema_version').get() as { version: number } | undefined;
  let version = row?.version ?? 0;
  if (!row) db.prepare('INSERT INTO schema_version (version) VALUES (0)').run();
  for (; version < MIGRATIONS.length; version++) {
    db.transaction(() => {
      db.exec(MIGRATIONS[version]);
      db.prepare('UPDATE schema_version SET version = ?').run(version + 1);
    })();
  }
  return db;
}

export const now = () => new Date().toISOString();

export function newId(prefix: string): string {
  const rand = crypto.randomUUID().replace(/-/g, '').slice(0, 12);
  return `${prefix}_${rand}`;
}
