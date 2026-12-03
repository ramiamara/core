import { create } from 'zustand';
import type { ViewId } from './office/layout';
import { api, type CompanyEvent, type Department, type EmployeeState, type EmployeeSummary, type Message, type Overview, type RuntimeState } from './api';

/** A visual effect triggered by a real backend event (task finished, approval needed…). */
export interface Pulse {
  id: number;
  employeeId: string;
  kind: 'done' | 'review' | 'failed' | 'approval' | 'denied';
  at: number;
}

interface CompanyStore {
  connected: boolean;
  overview: Overview | null;
  employees: EmployeeSummary[];
  departments: Department[];
  states: Record<string, RuntimeState>;
  /** Colleague an employee is currently working with, from real tool-call events. */
  collaboratingWith: Record<string, { target: string; until: number }>;
  feed: CompanyEvent[];
  messages: Message[];
  pulses: Pulse[];
  /** When each currently idle employee became idle (ms), from real state events. */
  idleSince: Record<string, number>;
  /** Show idle employees taking breaks (cafeteria, lounge, ping-pong). Only ever applies to idle people. */
  breaks: boolean;
  view: { id: ViewId; nonce: number };
  setBreaks(v: boolean): void;
  setView(v: ViewId): void;
  selected: string | null;
  panel: 'feed' | 'channels';
  setConnected(v: boolean): void;
  load(): Promise<void>;
  refreshOverview(): Promise<void>;
  select(id: string | null): void;
  setPanel(p: 'feed' | 'channels'): void;
  ingest(e: CompanyEvent): void;
  hello(overview: Overview, states: Record<string, RuntimeState>): void;
}

let pulseId = 0;
let overviewTimer: ReturnType<typeof setTimeout> | null = null;

export const useCompany = create<CompanyStore>((set, get) => ({
  connected: false,
  overview: null,
  employees: [],
  departments: [],
  states: {},
  collaboratingWith: {},
  feed: [],
  messages: [],
  pulses: [],
  idleSince: {},
  breaks: localStorage.getItem('aico.breaks') !== 'off',
  view: { id: 'floor', nonce: 0 },
  setBreaks: (v) => { localStorage.setItem('aico.breaks', v ? 'on' : 'off'); set({ breaks: v }); },
  setView: (id) => set((s) => ({ view: { id, nonce: s.view.nonce + 1 } })),
  selected: null,
  panel: 'feed',

  setConnected: (v) => set({ connected: v }),
  select: (id) => set({ selected: id }),
  setPanel: (p) => set({ panel: p }),

  async load() {
    const [employees, departments, overview, feed] = await Promise.all([
      api<EmployeeSummary[]>('/employees'),
      api<Department[]>('/departments'),
      api<Overview>('/overview'),
      api<CompanyEvent[]>('/activity?limit=80'),
    ]);
    const states: Record<string, RuntimeState> = {};
    const idleSince: Record<string, number> = {};
    // On load we do not know how long people have been idle, so count from now.
    for (const e of employees) {
      states[e.id] = e.state;
      if (e.state.state === 'idle') idleSince[e.id] = Date.now();
    }
    set({ employees, departments, overview, feed, states, idleSince });
  },

  async refreshOverview() {
    set({ overview: await api<Overview>('/overview') });
  },

  hello(overview, states) {
    set((s) => ({ overview, states: { ...s.states, ...states } }));
  },

  ingest(e) {
    const s = get();
    const patch: Partial<CompanyStore> = {};

    if (e.type === 'employee.state' && e.employeeId) {
      patch.states = { ...s.states, [e.employeeId]: { state: e.data.state as EmployeeState, detail: e.data.detail, currentTaskId: e.taskId, currentRunId: e.data.runId } };
      const idleSince = { ...s.idleSince };
      if (e.data.state === 'idle') idleSince[e.employeeId] ??= Date.now();
      else delete idleSince[e.employeeId];
      patch.idleSince = idleSince;
    }
    // Finished delegated work: the employee walks over to the person who delegated it (real hand-off).
    if ((e.type === 'task.done' || e.type === 'task.review') && e.employeeId && e.data?.parentAssignee && e.data.parentAssignee !== e.employeeId && s.employees.some((x) => x.id === e.data.parentAssignee)) {
      patch.collaboratingWith = { ...s.collaboratingWith, ...patch.collaboratingWith, [e.employeeId]: { target: e.data.parentAssignee, until: Date.now() + 12_000 } };
    }
    if (e.type === 'run.tool_call' && e.employeeId && e.data?.withEmployee && s.employees.some((x) => x.id === e.data.withEmployee)) {
      patch.collaboratingWith = { ...s.collaboratingWith, [e.employeeId]: { target: e.data.withEmployee, until: Date.now() + 12_000 } };
    }
    if (e.type === 'message.posted') {
      patch.messages = [...s.messages.slice(-300), e.data as Message];
    }
    const pulseKind: Record<string, Pulse['kind']> = {
      'task.done': 'done', 'task.review': 'review', 'task.failed': 'failed', 'approval.requested': 'approval', 'security.denied': 'denied',
    };
    if (pulseKind[e.type] && e.employeeId) {
      patch.pulses = [...s.pulses.filter((p) => Date.now() - p.at < 6000), { id: ++pulseId, employeeId: e.employeeId, kind: pulseKind[e.type], at: Date.now() }];
    }
    // The activity feed shows persisted events (id > 0); transient ones only drive the office.
    if (e.id > 0) patch.feed = [e, ...s.feed].slice(0, 300);
    if (['employee.hired', 'department.created'].includes(e.type)) void s.load();
    set(patch);

    if (e.id > 0 && !overviewTimer) {
      overviewTimer = setTimeout(() => {
        overviewTimer = null;
        void get().refreshOverview();
      }, 600);
    }
  },
}));
