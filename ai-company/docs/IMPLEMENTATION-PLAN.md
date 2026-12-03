# Implementation plan

Your message was cut off in Phase 7 ("Restarting the application without losing…"). I read it as "…losing data", and that scenario is covered below.

## Status

| Phase | Scope | Status |
|---|---|---|
| 1. Discovery & architecture | environment, Claude Code/SDK, video, architecture, folder structure, this plan | ✅ done. The video could not be inspected ([DISCOVERY.md](DISCOVERY.md#2-reference-video-httpsyoutubex_vrw6jwreq)); the inspected environment is the cloud container, not your computer |
| 2. HR & employee foundation | 16 employees, 8 departments, templates (`writeEmployee`), registry, org chart, RBAC permission model | ✅ done |
| 3. Agent execution engine | Claude Agent SDK provider, sessions, task assignment, delegation + review, inter-agent messaging, memory, monitoring, retries, recovery, emergency stop | ✅ done. Validated with real Claude runs |
| 4. Virtual office | 3D environment, characters, states, profiles, chat | ⏭ next |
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

The rest of the real scenarios will run once the UI exists, so you can watch them.

## Phase 4: virtual office (next)

- `application/web`: Vite + React + TypeScript + Tailwind + React Three Fiber (`three` 0.187, `@react-three/fiber` 9, drei). Served by the backend in production, Vite dev server in development.
- **Environment:** a stylised-realistic isometric headquarters on one floor. Zones come from `departments/*/department.json` (`zone`): executive office, reception, meeting room, presentation room, lounge, collaborative area, and one zone per department, laid out procedurally so new departments get a zone automatically. PBR materials, soft shadows, baked-look lighting, glass partitions, desks with monitors.
- **Characters:** one procedurally built, rigged low-poly human per employee, coloured from `appearance` (outfit, accent, traits). Animation clips: sit-and-type, think, read, walk, talk, present, wait, idle. No paid or third-party character assets without your approval.
- **State → behaviour** (from `/api/live` only): at desk typing (coding/writing), at desk with a thought bubble (thinking), at a bookshelf/screen (researching), walking to a colleague's desk (collaborating, using `withEmployee`), meeting room (in_meeting), amber hourglass badge (waiting_approval), red badge (blocked), a pulse on task completion. No animation without a backend event.
- **Interaction:** click an employee → profile drawer (identity, manager, current task, history, skills, memory index, permissions, performance, direct chat, "assign task").
- Performance budget: 60 fps with 50 employees on a mid-range laptop (instancing, LOD, shared materials).
- **Visual reference:** pending your screenshots of the reference video.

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
