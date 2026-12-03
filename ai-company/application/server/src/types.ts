/** Shared domain types for the AI Company OS backend. */

export type EmployeeState =
  | 'idle'
  | 'thinking'
  | 'working'
  | 'researching'
  | 'writing'
  | 'coding'
  | 'in_meeting'
  | 'collaborating'
  | 'waiting_approval'
  | 'blocked'
  | 'offline';

export interface Appearance {
  /** Primary outfit colour (hex), used by the 3D office. */
  color: string;
  /** Accent colour (hex). */
  accent: string;
  /** Free-form hints for the avatar renderer, e.g. "glasses", "long-hair". */
  traits?: string[];
}

/** Canonical employee record: frontmatter of employees/<id>/employee.md. */
export interface EmployeeProfile {
  id: string;
  name: string;
  title: string;
  department: string;
  /** Employee id of the manager, or "ceo". */
  manager: string;
  status: 'active' | 'suspended' | 'offboarded';
  model?: string;
  kpis: string[];
  skills: string[];
  appearance: Appearance;
  hiredAt: string;
  /** Markdown body of employee.md: the job description. */
  description: string;
}

/** Contents of employees/<id>/permissions.json. */
export interface EmployeePermissions {
  /** Built-in Claude Code tools this employee may use (Read, Write, Edit, Glob, Grep, WebSearch, WebFetch, Bash). */
  tools: string[];
  /** Company orchestration tools (see agents/companyTools.ts). */
  companyTools: string[];
  filesystem: {
    /** Read roots. Relative to the company root; templates: {self} {department} {project} {task-deliverables} {related-deliverables}. */
    read: string[];
    /** Write roots. Same template rules. */
    write: string[];
  };
  network: {
    webSearch: boolean;
    /** Domains WebFetch may reach. ["*"] means any public domain. */
    fetchDomains: string[];
  };
  /** Shell access. Off by default; when on, only these command prefixes run and shell metacharacters are refused. */
  shell: { enabled: boolean; allowedCommandPrefixes: string[] };
  /** Employee ids (or "subtree") this employee may delegate to. */
  delegation: 'none' | 'direct-reports' | 'subtree' | 'department-managers';
}

export interface Employee extends EmployeeProfile {
  permissions: EmployeePermissions;
  systemPrompt: string;
  responsibilities: string;
}

export type TaskStatus =
  | 'pending' // waiting on dependencies
  | 'ready' // can be picked up by the worker
  | 'in_progress' // an agent run is executing it
  | 'waiting_children' // delegated work outstanding
  | 'waiting_approval' // blocked on a CEO decision
  | 'review' // finished, awaiting CEO acceptance (root tasks only)
  | 'blocked' // agent reported a blocker
  | 'done'
  | 'failed'
  | 'cancelled';

export type Priority = 'low' | 'normal' | 'high' | 'urgent';

export interface Task {
  id: string;
  projectId: string | null;
  parentId: string | null;
  title: string;
  description: string;
  expectedDeliverable: string;
  assignee: string;
  createdBy: string;
  status: TaskStatus;
  priority: Priority;
  dueAt: string | null;
  attempts: number;
  maxAttempts: number;
  progress: number;
  resultSummary: string | null;
  failureReason: string | null;
  deliverables: string[];
  feedback: string | null;
  sessionId: string | null;
  createdAt: string;
  updatedAt: string;
  completedAt: string | null;
}

export type ApprovalKind =
  | 'hire'
  | 'new_department'
  | 'permission_change'
  | 'tool_access'
  | 'email_send'
  | 'financial_transaction'
  | 'ad_campaign'
  | 'external_publish'
  | 'strategic_decision'
  | 'shell_command'
  | 'other';

export interface Approval {
  id: string;
  kind: ApprovalKind;
  title: string;
  requestedBy: string;
  taskId: string | null;
  context: string;
  consequences: string;
  payload: unknown;
  status: 'pending' | 'approved' | 'rejected';
  securityReview: { recommendation: string; notes: string; reviewer: string } | null;
  decidedAt: string | null;
  decisionNote: string | null;
  createdAt: string;
}

export interface CompanyEvent {
  id: number;
  ts: string;
  type: string;
  actor: string;
  employeeId: string | null;
  taskId: string | null;
  summary: string;
  data: unknown;
}
