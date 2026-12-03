import type { CompanyActions, RunContext } from '../actions.js';
import type { PolicyContext } from '../security/policy.js';
import type { Employee } from '../types.js';

/** Events a provider streams while an agent runs. They drive run logs, employee state and the 3D office. */
export type AgentEvent =
  | { type: 'session'; sessionId: string; model?: string }
  | { type: 'text'; text: string }
  | { type: 'tool_call'; id: string; name: string; input: unknown }
  | { type: 'tool_result'; id: string; isError: boolean; content: string }
  | { type: 'policy_denied'; name: string; reason: string };

export interface AgentRunRequest {
  employee: Employee;
  systemPrompt: string;
  prompt: string;
  /** Claude session to resume, when continuing a conversation or a task. */
  resumeSessionId: string | null;
  model: string;
  ctx: RunContext;
  policy: PolicyContext;
  actions: CompanyActions;
  abort: AbortController;
  maxTurns: number;
  maxBudgetUsd?: number;
  onEvent: (e: AgentEvent) => void;
}

export interface AgentRunResult {
  status: 'succeeded' | 'failed' | 'aborted';
  sessionId: string | null;
  finalText: string;
  error?: string;
  costUsd?: number;
  turns?: number;
}

/**
 * Pluggable AI provider. The Claude Agent SDK provider is the production implementation;
 * new providers implement the same contract (and must enforce the same policy on every tool call).
 */
export interface AgentProvider {
  readonly name: string;
  run(req: AgentRunRequest): Promise<AgentRunResult>;
}
