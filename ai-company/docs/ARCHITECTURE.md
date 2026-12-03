# Architecture

```
 CEO (browser UI — Phase 4/5)          REST + WebSocket (127.0.0.1, CEO bearer token)
        │                                              │
        ▼                                              ▼
 ┌──────────────────────────────── application/server (Node 22, TypeScript) ───────────────────────────────┐
 │  api.ts ── Fastify routes, /api/live WebSocket                                                          │
 │  company.ts ── wires everything                                                                         │
 │                                                                                                          │
 │  Registry ◄── employees/*/employee.md, permissions.json, departments/*  (files = source of truth)       │
 │  TaskStore ── tasks, dependencies, delegation tree, state machine, restart recovery                     │
 │  Approvals ── CEO queue, Security review tasks, effects (hire, department, permissions)                 │
 │  Messaging ── DMs, department + company channels, meetings; FTS5 search; unread inbox per employee      │
 │  CompanyActions ── every action an agent can take, validated on the backend                            │
 │  Runtime ── scheduler loop, concurrency, runs, retries/backoff, state mapping, chat, emergency stop     │
 │  EventBus ── activity feed (persisted) + live events │ AuditLog ── append-only SHA-256 chain            │
 │                                                                                                          │
 │  AgentProvider ──► ClaudeAgentSdkProvider ──► query() ──► Claude Code agent loop                        │
 │                      ├─ systemPrompt  (company + role + protocol + permissions + skills + memory index) │
 │                      ├─ tools         (only the employee's built-ins)                                   │
 │                      ├─ mcpServers.company (in-process tools from CompanyActions, filtered per employee)│
 │                      ├─ hooks.PreToolUse → policy engine (EVERY tool call)  · canUseTool → same policy  │
 │                      └─ settingSources [] · cwd employees/<id> · resume <session> · budget/turn caps    │
 └─────────────────────────────────────────────── SQLite: database/company.db ─────────────────────────────┘
```

## Task lifecycle

```
pending ──deps done──► ready ──worker──► in_progress ──complete_task──► done            (sub-task)
   │                    ▲                    │                       └─► review ──CEO accept──► done   (root task from CEO)
   └─dep failed─► blocked│                   ├─delegate_task / request_revision──► waiting_children ──all children finished──► ready (manager resumed to review)
                         │                   ├─request_approval / propose_hire ──► waiting_approval ──CEO decision──► ready (with the decision as feedback)
                         │                   ├─block_task ──► blocked (manager notified)      ├─fail_task ──► failed
                         └──retry (backoff)──┴─run error / ended without reporting (attempts < max) ; else failed
```

- **No fake completion:** `complete_task` requires at least one real, non-empty file inside `deliverables/<task-id>/`, refuses while delegated work is open, and the runtime never infers success: a run that ends without reporting is retried with a nudge, then failed with the reason.
- **Delegation:** `Registry.canDelegate` (GM → department managers and own reports; managers → their subtree; others → nobody). Children inherit project, priority and deadline. Parents resume in the **same Claude session** with a summary of each child's outcome and deliverables, then review (`request_revision`) or integrate.
- **Chat to work:** in a conversation, an agent turns a CEO request into a tracked task with `open_task` (created by the CEO, the original message quoted verbatim). Work is never done silently in chat.
- **Recovery:** on start, `in_progress` tasks go back to `ready`, `running` runs are marked aborted, and sessions are resumed from the stored session id.

## Employee state (drives the 3D office)

States come only from real backend events:

| Event | State |
|---|---|
| run started / assistant text | `thinking` |
| `Write`/`Edit` on code files / `Bash` | `coding` |
| `Write`/`Edit` on documents | `writing` |
| `WebSearch` / `WebFetch` | `researching` |
| `Read` / `Glob` / `Grep` / memory | `working` |
| `delegate_task`, `send_message`, `request_revision`, `read_task` | `collaborating` (event carries `withEmployee`) |
| `request_approval`, `request_permission`, `propose_hire` | `waiting_approval` |
| no run + a task waiting on the CEO / blocked | `waiting_approval` / `blocked` |
| meeting run (Phase 6) | `in_meeting` |
| otherwise | `idle` |

## Security model

1. **Isolation:** `settingSources: []`, only the employee's built-in tools, cwd = `employees/<id>`.
2. **Every tool call validated** by the `PreToolUse` hook → `checkToolCall()` (`src/security/policy.ts`):
   - file tools: path resolved with symlinks followed; must be inside the company root; never `database/`, `.env`, keys, credentials, `.git`, `node_modules`; writes never to identity/permission/policy/audit/application files; read/write roots from `permissions.json` with templates `{self}`, `{department}`, `{project}`, `{task-deliverables}`, `{related-deliverables}`; glob patterns may not contain `..` or absolute paths.
   - `WebFetch`: http(s) only, per-employee domain allowlist, private/loopback networks always refused (protects the local API).
   - `Bash`: disabled by default; when enabled, an allowlist of command prefixes, with no shell metacharacters or absolute/parent paths.
   - MCP: only the in-process `company` server, only tools listed in `companyTools`.
3. **Approvals:** emails, spending, campaigns, publishing, financial transactions, strategic decisions, tool/permission/shell access, hiring and new departments become approvals. Security-relevant kinds automatically get a Security Officer review task. Only the CEO decides (`Approvals.decide` refuses any other decider, and no agent tool or route can reach it). Hire and permission payloads are validated against the policy ceiling *before* they reach the CEO.
4. **Audit:** `audit_log` is hash-chained (each entry's SHA-256 covers the previous hash), with database triggers refusing UPDATE/DELETE. `GET /api/audit/verify` recomputes the chain. Also mirrored to `audit-logs/YYYY-MM-DD.jsonl`.
5. **Secrets:** redacted (API-key, token and private-key patterns; secret-named fields) from events, messages, memory, run logs and audit entries. Credentials belong in environment variables or the OS keychain, never in the workspace. Agents cannot read `database/` (which holds the CEO token).
6. **Local API:** binds to 127.0.0.1; every route and the WebSocket require the CEO token (constant-time comparison).
7. **Emergency stop:** aborts every run's `AbortController`, refuses new runs and chats, persists across restarts until `POST /api/resume`.
8. **Budgets:** `maxTurnsPerRun`, `maxBudgetUsdPerRun`, `maxConcurrentAgents` in `company.config.json`; per-run cost recorded.

## Data model (SQLite)

`tasks`, `task_deps`, `projects`, `runs`, `run_events`, `approvals`, `channels`, `messages` (+ `messages_fts`), `conversation_sessions`, `events`, `audit_log`, `employee_runtime`, `company_state`. Employee and department definitions stay in files, so they can be reviewed in git and edited by hand.

## Main API

| Method | Path | |
|---|---|---|
| GET | `/api/overview`, `/api/performance`, `/api/org-chart`, `/api/departments` | dashboard data |
| GET | `/api/employees`, `/api/employees/:id` | profiles, state, tasks, runs, memory index, performance |
| GET/POST | `/api/tasks`, `/api/tasks/:id`, `/api/tasks/:id/{accept,revise,cancel}` | task management |
| GET | `/api/runs/:id/events` | full tool-call trace of a run |
| GET/POST | `/api/approvals`, `/api/approvals/:id/{approve,reject}` | CEO approval queue |
| POST | `/api/chat/:employeeId`, `/api/channels/:id/post` | conversations (DM, `dept:<id>`, `company`) |
| GET | `/api/channels`, `/api/channels/:id/messages`, `/api/search?q=` | communication history and search |
| GET | `/api/activity`, `/api/audit`, `/api/audit/verify` | feed and audit |
| POST | `/api/emergency-stop`, `/api/resume` | company-wide stop |
| GET | `/api/claude-sessions`, `/api/claude-sessions/:id` | existing Claude Code sessions (read-only) |
| WS | `/api/live?token=` | live events |
