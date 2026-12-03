# Phase 1: discovery report

Date: 2026-12-03. This records what was actually inspected, and what could not be.

## 1. Where this was built (important)

This build ran in a **Claude Code cloud session**: an isolated Linux container with your GitHub repository `ramiamara/core` cloned into it. It is **not your computer**. I could not inspect your machine, your local Claude Code installation, your local sessions, skills or files. Everything below about "the environment" describes the container. When you run the app locally, `npm test` and `npm run e2e:real` re-validate it on your machine.

| Item | Found in the container |
|---|---|
| OS | Linux 6.18 |
| Node.js | 22.23.5 (npm 10.9.9) |
| Claude Code CLI | 2.1.335 |
| Claude Agent SDK (`@anthropic-ai/claude-agent-sdk`) | 0.3.335. Installed and **verified with real calls** |
| .NET SDK | **not installed** |
| Python | 3.13 |
| Repository | `ramiamara/core`: a fork of the `dotnet/core` documentation repo (release notes, docs). No application code. The company lives in a new self-contained `ai-company/` folder. |

## 2. Reference video (https://youtu.be/X_vrw6JwrEQ)

**I could not inspect the video.** Nothing in this project is based on observations of it.

- Direct fetch of `www.youtube.com`: refused by the container's network policy (proxy 403).
- Web-fetch tool: DNS resolution for `www.youtube.com` failed (host not allowed in this session).
- Transcript/metadata API via your Composio connector: refused because the Composio wallet has no credits (no charge was made).

So I could not inspect the office design, employee animations, org structure, interactions, task workflow or dashboard shown in the video. The design follows your written specification. To use the video as the visual reference in Phase 4, any one of these is enough:
1. Paste 5–10 screenshots (office overview, an employee close-up, the dashboard, the chat/meeting UI) into the conversation; or
2. Add credits to Composio (the transcript call costs about $0.001); or
3. Allow `www.youtube.com` in this cloud environment's network settings (gives the page and captions, not the visuals).

## 3. Claude Code integration options

| Mechanism | What it gives | Used for |
|---|---|---|
| **Claude Agent SDK `query()`** (TypeScript) | Runs the Claude Code agent loop programmatically: custom system prompt, per-run tool set, in-process MCP tools, `PreToolUse` hooks, `canUseTool`, `resume` of sessions, cost/turn accounting, `AbortController` | **All agent execution** (new managed sessions) |
| `createSdkMcpServer` + `tool()` | Company tools (delegate, complete, approvals, memory…) served in-process, enforced by the backend | Company tool layer |
| `listSessions()` / `getSessionMessages()` | Read existing Claude Code session transcripts from `~/.claude/projects` | Read-only view of **existing** sessions (`GET /api/claude-sessions`) |
| `resume: <session_id>` | Continue a persisted session | Employee conversations and tasks resume their own sessions |

Verified in the container: a real `query()` call (`claude-haiku-5-5`, $0.0004), then three full scenarios (see [../reports/validation](../reports/validation)).

### What is and is not synchronised

- **New managed agent sessions**: every employee run is a real Claude Code session created by the SDK and recorded (id, model, cost, turns, every tool call) in `runs` / `run_events`. Conversations reuse one session per (employee, channel); tasks reuse one session per task. **Verified across an application restart.**
- **Existing Claude Code sessions** (ones you start yourself in a terminal or IDE): there is **no supported interface to attach to, or live-synchronise with, a running interactive CLI session**. The app can *list and read* their transcripts through the SDK (read-only). Resuming one of them as an employee would be possible through `resume`, but it is deliberately not offered: it would run that session under company permissions it was not created with.
- **Shared company memory**: files in `company/`, `shared-knowledge/`, `skills/`, read through the policy engine. Not Claude Code's own memory feature (agents run with `settingSources: []`).
- **Employee memory**: `employees/<id>/memory/*.md`, private per employee, written through `memory_write`, indexed into each run's system prompt.
- **Conversation history**: the `messages` table (persistent, full-text searchable) is the source of truth for the UI. The Claude session holds the model-side context.
- **Execution events**: SDK stream → `run_events` → company event bus → WebSocket (`/api/live`). The office will be driven only by these.

## 4. Architecture decision: Node/TypeScript backend instead of .NET

You preferred .NET 10 unless the Claude integration required otherwise. It does:
- The Agent SDK is published for **TypeScript and Python only**. A .NET backend would need a Node sidecar for every agent call, with hooks, in-process MCP tools and permission callbacks crossing a process boundary. That adds complexity exactly where the security checks live.
- .NET is not installed in the build environment, so nothing .NET-based could have been tested here.
- One language across backend and the planned React/Three.js frontend.

The provider is an interface (`AgentProvider`), so other AI providers can be added later. A .NET service can still be added for business domains (e.g. finance integrations) behind the REST API.
