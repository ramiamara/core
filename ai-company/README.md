# AI Company OS

A local, multi-agent operating system for an AI company. You are the CEO. Every employee is an independent Claude agent with a role, system prompt, private memory, skills, permissions, KPIs and a manager. Work runs through a persistent task orchestrator: delegation, review, approvals, retries and audit. Execution goes through the **Claude Agent SDK**, the documented programmatic interface to Claude Code.

> **Status (Phase 1–4 of 7):** company workspace, employee foundation, permission model, the agent execution engine and the 3D virtual office are built and tested, including against real Claude runs. The full CEO dashboard (approval queue, task board, org chart, performance views) is Phase 5 (see [docs/IMPLEMENTATION-PLAN.md](docs/IMPLEMENTATION-PLAN.md)).

![The virtual office](docs/screenshots/phase4-office.png)

## Quick start

Requirements: Node.js 22+, and Claude Code authenticated on this machine (`claude` logged in, or `ANTHROPIC_API_KEY` set). The Agent SDK uses the same authentication.

```bash
cd ai-company/application/server
npm install
npm run seed      # creates/refreshes the company workspace (idempotent; keeps existing files)
npm test          # 22 tests: security policy, orchestration, approvals, recovery, API
npm start         # API on http://127.0.0.1:4870/api

# The virtual office (built once; the server then serves it on the same local address)
cd ../web
npm install
npm run build     # → application/web/dist, served at http://127.0.0.1:4870/
# or, while developing the UI: npm run dev  (http://localhost:5173, proxies /api to the server)
```

Open http://127.0.0.1:4870/ and paste the CEO token (below). The office (top-down, departments on the left, meeting room, cafeteria, lounge and playground on the right) shows every employee; their work state comes only from live backend events (`/api/live`). People walk to a colleague when they really delegate or hand work back. Idle employees may be shown on a coffee or ping-pong break; you can turn that off in the Live states panel. Click a person for their profile, tasks, memory, permissions, direct chat and "assign task"; answer a blocked task or accept/send back finished work from the same drawer. The right panel has the activity feed and the company/department channels with full-text search. The red button is the company-wide emergency stop.

On first start a CEO token is written to `database/ceo-token` (owner-only, git-ignored). Every API call needs it:

```bash
TOKEN=$(cat ../../database/ceo-token)
api() { curl -s -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' "$@"; }

api http://127.0.0.1:4870/api/overview
# Assign a task (the agent really runs, writes deliverables/<task-id>/…, and reports back)
api -X POST http://127.0.0.1:4870/api/tasks -d '{"assignee":"general-manager","title":"Prepare a complete marketing strategy for our new product","description":"…","expectedDeliverable":"strategy report"}'
# Talk to an employee (persistent Claude session per conversation)
api -X POST http://127.0.0.1:4870/api/chat/general-manager -d '{"text":"What is the status of the company?"}'
# Approval queue and decisions (CEO only)
api http://127.0.0.1:4870/api/approvals?status=pending
api -X POST http://127.0.0.1:4870/api/approvals/<id>/approve -d '{"note":"OK"}'
# Accept or send back finished work
api -X POST http://127.0.0.1:4870/api/tasks/<id>/accept
api -X POST http://127.0.0.1:4870/api/tasks/<id>/revise -d '{"feedback":"…"}'
# Emergency stop (aborts every running agent; persists across restarts) and resume
api -X POST http://127.0.0.1:4870/api/emergency-stop -d '{"reason":"…"}'
api -X POST http://127.0.0.1:4870/api/resume
```

Live events (the feed that drives the 3D office): `ws://127.0.0.1:4870/api/live?token=$TOKEN`.

Validate against real Claude (uses a temporary copy of the workspace, costs a few cents): `npm run e2e:real`.

**Before real work, fill in [`company/identity.md`](company/identity.md) and [`company/objectives.md`](company/objectives.md).** Agents read them on every run; they currently hold placeholders, and the agents say so in their deliverables instead of inventing a product.

## Layout

```
ai-company/
├── company.config.json        runtime settings (model, concurrency, budgets, schedules)
├── company/                   identity, mission, policies, objectives, organizational-chart.json (generated)
├── departments/<id>/          department.json + shared department area
├── employees/<id>/            employee.md (profile + job description, source of truth)
│                              system-prompt.md · responsibilities.md · permissions.json
│                              memory/ (private) · history/runs.jsonl · skills/ · tasks/
├── skills/<id>/SKILL.md       company skill library (skills/drafts/ for AI Trainer proposals)
├── shared-knowledge/          company knowledge base (AI Trainer maintains)
├── deliverables/<task-id>/    every task's output files (verified on completion)
├── projects/ meetings/ reports/ approvals/ tasks/
├── audit-logs/                daily JSONL mirror of the hash-chained audit log
├── integrations/              finance-imports/ (the only source of financial data)
├── database/                  SQLite (company.db) + CEO token — git-ignored
├── docs/                      DISCOVERY · ARCHITECTURE · IMPLEMENTATION-PLAN
└── application/server/        TypeScript backend (Fastify + SQLite + Claude Agent SDK)
```

Runtime data (database, deliverables, memories, audit logs, run history) is git-ignored by default.

## The company

| Department | Manager | Team |
|---|---|---|
| General Management | Alexandra Reed — General Manager (reports to CEO) | |
| Human Resources | Samuel Okafor — HR Manager | |
| Operations | Mei Lin Zhao — Operations Manager | Clara Moreau — Executive Secretary |
| AI Research & Training | Ravi Menon — AI Trainer & Researcher | |
| Security | Viktor Halvorsen — Chief Security Officer | |
| Finance | Isabelle Laurent — CFO | Daniel Kowalski — Accountant |
| Marketing | Sofia Marquez — Marketing Manager | Jonah Whitaker — Media Buyer · Amara Nwosu — Copywriter · Lucas Ferreira — Automation Specialist |
| Technology & Product | Hiroshi Tanaka — CTO | Nadia Haddad — Senior Full-Stack Developer · Erik Johansson — DevOps Engineer · Priya Raman — Product Manager |

New employees and departments are added by HR (`propose_hire`), reviewed by Security, and created only after your approval, with no code change.

## Security in one paragraph

Agents run with `settingSources: []` (your personal Claude settings, CLAUDE.md, hooks and MCP servers are not loaded), receive only the built-in tools in their `permissions.json`, and **every tool call passes a `PreToolUse` hook** that checks paths (symlinks resolved, workspace-only, no secrets/database/identity/permission files), network domains (no private networks), shell (off by default; allowlisted prefixes without metacharacters for DevOps) and company tools. Sensitive actions become approvals that only the CEO can decide. Nobody can grant themselves permissions. Approvals, denials and external actions go to an append-only, hash-chained audit log (UPDATE/DELETE refused by the database). Secrets are redacted from logs, messages and events. Details: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md#security-model).
