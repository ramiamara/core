# Implementation plan

Your message was cut off in Phase 7 ("Restarting the application without losing…"). I read it as "…losing data", and that scenario is covered below.

## Status

| Phase | Scope | Status |
|---|---|---|
| 1. Discovery & architecture | environment, Claude Code/SDK, video, architecture, folder structure, this plan | ✅ done. The video could not be inspected ([DISCOVERY.md](DISCOVERY.md#2-reference-video-httpsyoutubex_vrw6jwreq)); the inspected environment is the cloud container, not your computer |
| 2. HR & employee foundation | 16 employees, 8 departments, templates (`writeEmployee`), registry, org chart, RBAC permission model | ✅ done |
| 3. Agent execution engine | Claude Agent SDK provider, sessions, task assignment, delegation + review, inter-agent messaging, memory, monitoring, retries, recovery, emergency stop | ✅ done. Validated with real Claude runs |
| 4. Virtual office | 3D environment, characters, states, profiles, chat | ✅ done. Verified in a real browser against real Claude runs (see below) |
| 5. CEO dashboard | approvals, tasks, reports, feed, performance | backend APIs done; UI pending |
| 6. Advanced | meetings + voice, scheduler, integrations, onboarding UI | partly (recruitment + departments done in backend) |
| 7. Testing & validation | real scenarios | 22 automated tests + real e2e for 3 scenarios; rest below |

## Phase 7 scenarios: where each stands

| Scenario | Automated test (scripted model) | Real Claude run |
|---|---|---|
| Assign a task to an employee | ✅ | ✅ Copywriter → real `taglines.md` |
| Delegate between two agents | ✅ (GM → MM → 3 specialists, dependency, revision round) | ✅ MM → Copywriter → MM review |
| Complete a task with a real deliverable | ✅ (fake completion refused) | ✅ |
| Request a new employee | ✅ (HR proposal → Security review → CEO approve/reject → files + org chart) | not yet run with real Claude |
| Request a new permission | ✅ (denied call → request → Security review → CEO) | not yet run with real Claude |
| Reject a sensitive action | ✅ | not yet run with real Claude |
| Recover a previous conversation | ✅ | ✅ same session resumed after restart |
| Restart without losing data | ✅ (interrupted tasks re-queued, sessions resumed, halt persisted) | ✅ |

The remaining real scenarios (hire, permission request, rejection) run in Phase 5 through the approval queue UI, so you can watch them in the office.

## Phase 4: virtual office (done)

What was built (`application/web`, Vite + React 19 + TypeScript + Tailwind 4 + React Three Fiber / drei / three 0.187; served by the backend from `application/web/dist`):

- **Floor plan** generated from `departments/*/department.json`: a front strip of shared rooms (executive office, collaboration hub, presentation room, meeting room, lounge, reception) and one glass-partitioned zone per department behind a corridor. A new department gets a zone automatically.
- **Characters:** one procedurally built, rigged low-poly person per employee (outfit and accent from `appearance`, hair and skin from a hash of the id, traits such as glasses, beard, headphones, blazer, hoodie). No third-party assets.
- **State → behaviour, from `/api/live` only:** seated and typing at a state-dependent speed (working/writing/coding), hand to chin (thinking), scanning the screen (researching), walking along the corridors to a colleague's desk and gesturing (collaborating, from the `withEmployee` field on real delegate/message tool calls), walking to the meeting room (in_meeting), checking a watch with an amber pulsing badge (waiting for approval), hands on head with a red pulsing badge (blocked), leaning back (idle), a floating icon and ring when a task completes, fails, goes to review or a policy denial happens. Desk monitors glow in the state colour. Nothing animates without a backend event, and an idle company is visibly idle.
- **Profile drawer** (click a person or their name chip): identity, department, manager, live state and current tool, current/latest open task with progress, recorded performance (tasks, success and on-time rates, runs, AI spend), KPIs, assign-task form, task history with result summaries and deliverable viewer, **CEO actions on a task** (accept, request changes, answer a blocked task, retry a failed one with guidance), skills, private memory (readable), recent real Claude runs with turns and cost, and the enforced permissions.
- **Communication:** direct chat per employee (persistent Claude session), company and department channels (the manager answers), full-text search, and browser dictation (Web Speech API) where the browser supports it. The dictated text goes to the real agent like typed text; voice output is Phase 6.
- **Top bar:** live connection, working/active employees, in progress, queued, items waiting for the CEO, blocked, done, AI spend, emergency stop / resume.
- **Backend additions:** static serving of the web app with an SPA fallback; `GET /api/files?path=` for reading work products (deliverables, projects, reports, shared knowledge, company and department files only; database, secrets and anything outside the workspace are refused; content redacted); event summaries use display names.

Verification (real Claude, `claude-haiku-5-5`, a temporary copy of the workspace, about $0.02):

1. Copywriter task: avatar went to **Thinking** in the office within the same second as `run.started`, then the task went to review with a real `taglines.md`.
2. Marketing Manager task without product information: she **refused to invent a product** and blocked the task with the four inputs she needed. The office showed "Sofia · Blocked" with the red badge.
3. The CEO answered in the drawer ("Send & resume"). Run log: 08:20:39 `delegate_task` → Copywriter; 08:20:49 Copywriter `Write` + `complete_task`; 08:20:52 Marketing Manager resumed, `Read` the options, `Write` `slogan.md`, `complete_task` → CEO review. The drawer showed her review notes and the file.

Screenshots: [office](screenshots/phase4-office.png), [blocked employee](screenshots/phase4-blocked-employee.png), [review flow](screenshots/phase4-review-flow.png).

Not done or not measured yet:
- **Performance target** (60 fps with 50 employees on a mid-range laptop) is not measured. The test browser renders WebGL in software. No instancing or LOD yet; fine at 16 employees, to revisit with many more.
- Researching is shown at the desk; there is no walk to a bookshelf.
- **Visual reference:** still none. The reference video could not be inspected (Phase 1), so the look is my own design. Send screenshots if you want it closer to the video.
- The production bundle is a single 1.2 MB chunk (335 kB gzipped). It loads locally, so this is acceptable for now.

## Phase 5: CEO control center

Overview tiles, task board (by status/department, with dependencies and deliverables), Waiting-for-CEO queue (context, consequences, Security recommendation, approve/reject with note), org chart (live from `/api/org-chart`, open positions), performance (per employee and department, success and on-time rates, AI spend), activity feed, emergency stop button, audit verification.

## Phase 6: advanced

- **Meetings:** `meeting` channels; the CEO picks attendees and an agenda; the facilitator (Secretary) runs rounds in which each attendee's agent answers in its own session (state `in_meeting`); minutes, decisions and action items become tasks.
- **Voice:** browser Web Speech API for speech-to-text input. Text-to-speech through the browser, or ElevenLabs if you approve the integration (needs an API key; it is a paid service). Voice always goes to the real agents.
- **Scheduler:** `schedules` in `company.config.json` (cron). Each firing creates a normal, visible task (morning briefing, progress check, evening report); all three are disabled until you enable them.
- **Integrations** (each with Security review + CEO approval): calendar and email (drafts; sending is an approval), finance import parsers, ad platforms (read-only first).
- **HR UI:** recruitment form, onboarding and offboarding (status → offboarded, sessions closed, permissions emptied).

## Known limitations

- An agent cannot be prevented from *writing* something inaccurate in a deliverable; honesty is enforced structurally (files must exist, failures are explicit, finance only from imports) and by review, not guaranteed.
- No live sync with Claude Code sessions you start yourself (no supported interface); read-only listing is provided.
- Email/ads/finance approvals record the decision and resume the agent, but there are no external connectors yet, so nothing is actually sent or spent (by design, until you approve integrations).
- The `TodoWrite`/subagent features of Claude Code are not exposed to employees; delegation goes through the company task system so it is tracked.
