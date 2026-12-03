export type EmployeeState =
  | 'idle' | 'thinking' | 'working' | 'researching' | 'writing' | 'coding'
  | 'in_meeting' | 'collaborating' | 'waiting_approval' | 'blocked' | 'offline';

export interface RuntimeState {
  state: EmployeeState;
  detail: string | null;
  currentTaskId: string | null;
  currentRunId?: string | null;
  updatedAt?: string;
}

export interface EmployeeSummary {
  id: string;
  name: string;
  title: string;
  department: string;
  manager: string;
  appearance: { color: string; accent: string; traits?: string[] };
  skills: string[];
  kpis: string[];
  state: RuntimeState;
}

export interface Department {
  id: string;
  name: string;
  manager: string | null;
  description: string;
  zone: string;
}

export interface Task {
  id: string;
  projectId: string | null;
  parentId: string | null;
  title: string;
  description: string;
  expectedDeliverable: string;
  assignee: string;
  createdBy: string;
  status: string;
  priority: string;
  dueAt: string | null;
  attempts: number;
  maxAttempts: number;
  progress: number;
  resultSummary: string | null;
  failureReason: string | null;
  deliverables: string[];
  createdAt: string;
  updatedAt: string;
  completedAt: string | null;
}

export interface EmployeeDetail extends EmployeeSummary {
  description: string;
  responsibilities: string;
  systemPrompt: string;
  status: string;
  hiredAt: string;
  permissions: {
    tools: string[];
    companyTools: string[];
    filesystem: { read: string[]; write: string[] };
    network: { webSearch: boolean; fetchDomains: string[] };
    shell: { enabled: boolean; allowedCommandPrefixes: string[] };
    delegation: string;
  };
  tasks: Task[];
  runs: { id: string; kind: string; task_id: string | null; status: string; cost_usd: number | null; turns: number | null; started_at: string; ended_at: string | null; error: string | null }[];
  memory: { name: string; firstLine: string; bytes: number }[];
  performance?: { tasksTotal: number; done: number; failed: number; blocked: number; successRate: number | null; onTimeRate: number | null; runs: number; aiSpendUsd: number };
}

export interface CompanyEvent {
  id: number;
  ts: string;
  type: string;
  actor: string;
  employeeId: string | null;
  taskId: string | null;
  summary: string;
  data: any;
}

export interface Message {
  id: number;
  channelId: string;
  sender: string;
  text: string;
  runId: string | null;
  ts: string;
}

export interface Channel {
  id: string;
  kind: 'dm' | 'department' | 'company' | 'meeting';
  name: string;
}

export interface Overview {
  company: string;
  halted: boolean;
  employees: { total: number; active: number; working: number; waiting: number; blocked: number };
  tasks: Record<string, number>;
  projects: number;
  pendingApprovals: number;
  runs: { total: number; succeeded: number; failed: number; aiSpendUsd: number };
  running: { runId: string; employeeId: string; taskId: string | null }[];
}

const TOKEN_KEY = 'aico.ceoToken';
export const getToken = () => localStorage.getItem(TOKEN_KEY) ?? '';
export const setToken = (t: string) => localStorage.setItem(TOKEN_KEY, t.trim());
export const clearToken = () => localStorage.removeItem(TOKEN_KEY);

export class ApiError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

export async function api<T>(path: string, init: { method?: string; body?: unknown } = {}): Promise<T> {
  const res = await fetch(`/api${path}`, {
    method: init.method ?? 'GET',
    headers: { Authorization: `Bearer ${getToken()}`, ...(init.body !== undefined ? { 'Content-Type': 'application/json' } : {}) },
    body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
  });
  const text = await res.text();
  const data = text ? JSON.parse(text) : null;
  if (!res.ok) throw new ApiError(res.status, data?.error ?? res.statusText);
  return data as T;
}

export function dmChannel(employeeId: string) {
  return `dm:${['ceo', employeeId].sort().join(':')}`;
}
