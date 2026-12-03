import { query, type HookCallback, type CanUseTool } from '@anthropic-ai/claude-agent-sdk';
import { companyRoot } from '../paths.js';
import { checkToolCall, employeeCwd } from '../security/policy.js';
import { companyMcpServer } from './companyTools.js';
import type { AgentProvider, AgentRunRequest, AgentRunResult } from './provider.js';

const BUILTIN = ['Read', 'Write', 'Edit', 'Glob', 'Grep', 'WebSearch', 'WebFetch', 'Bash', 'TodoWrite'];

function contentToText(c: unknown): string {
  if (typeof c === 'string') return c;
  if (Array.isArray(c)) return c.map((b: any) => (b?.type === 'text' ? b.text : '')).join('');
  return '';
}

/**
 * Runs an employee through the Claude Agent SDK (the documented programmatic interface to Claude Code).
 *
 * Isolation: settingSources [] (your personal ~/.claude settings, CLAUDE.md, hooks and MCP servers are NOT loaded),
 * only the employee's authorised built-in tools are made available, and a PreToolUse hook validates every single
 * tool call against the company policy engine before it executes.
 */
export class ClaudeAgentSdkProvider implements AgentProvider {
  readonly name = 'claude-agent-sdk';

  async run(req: AgentRunRequest): Promise<AgentRunResult> {
    const { employee, ctx, policy } = req;
    const builtins = employee.permissions.tools.filter((t) => BUILTIN.includes(t));
    const mcp = companyMcpServer(req.actions, ctx, employee.permissions.companyTools);

    const gate = (toolName: string, input: Record<string, unknown>) => {
      const d = checkToolCall(toolName, input, policy);
      if (!d.allow) req.onEvent({ type: 'policy_denied', name: toolName, reason: d.reason });
      return d;
    };

    const preToolUse: HookCallback = async (input) => {
      if (input.hook_event_name !== 'PreToolUse') return {};
      const d = gate(input.tool_name, (input.tool_input ?? {}) as Record<string, unknown>);
      return {
        hookSpecificOutput: {
          hookEventName: 'PreToolUse',
          permissionDecision: d.allow ? 'allow' : 'deny',
          permissionDecisionReason: d.allow ? 'Authorised by company policy' : d.reason,
        },
      };
    };

    // Fallback for any permission prompt the CLI raises: same policy, never a blanket allow.
    const canUseTool: CanUseTool = async (toolName, input) => {
      const d = gate(toolName, input);
      return d.allow ? { behavior: 'allow', updatedInput: input } : { behavior: 'deny', message: d.reason };
    };

    let sessionId: string | null = req.resumeSessionId;
    let finalText = '';
    try {
      const q = query({
        prompt: req.prompt,
        options: {
          model: req.model,
          systemPrompt: req.systemPrompt,
          tools: builtins,
          // No allowedTools: nothing is pre-approved. The PreToolUse hook authorises or denies every call,
          // and canUseTool applies the same policy to anything that still reaches a permission prompt.
          mcpServers: { company: mcp.server },
          hooks: { PreToolUse: [{ hooks: [preToolUse] }] },
          canUseTool,
          permissionMode: 'default',
          settingSources: [],
          cwd: employeeCwd(employee),
          additionalDirectories: [companyRoot()],
          resume: req.resumeSessionId ?? undefined,
          persistSession: true,
          maxTurns: req.maxTurns,
          maxBudgetUsd: req.maxBudgetUsd,
          abortController: req.abort,
          env: { ...process.env, CLAUDE_AGENT_SDK_CLIENT_APP: 'ai-company-os/0.1' },
        },
      });

      for await (const m of q) {
        if (m.type === 'system' && m.subtype === 'init') {
          sessionId = m.session_id;
          req.onEvent({ type: 'session', sessionId: m.session_id, model: m.model });
        } else if (m.type === 'assistant' && !m.parent_tool_use_id) {
          for (const b of m.message.content as any[]) {
            if (b.type === 'text' && b.text.trim()) {
              finalText = b.text;
              req.onEvent({ type: 'text', text: b.text });
            } else if (b.type === 'tool_use') {
              req.onEvent({ type: 'tool_call', id: b.id, name: b.name, input: b.input });
            }
          }
        } else if (m.type === 'user' && !m.parent_tool_use_id) {
          const content = (m.message as any).content;
          if (Array.isArray(content)) {
            for (const b of content) {
              if (b?.type === 'tool_result') req.onEvent({ type: 'tool_result', id: b.tool_use_id, isError: !!b.is_error, content: contentToText(b.content).slice(0, 4000) });
            }
          }
        } else if (m.type === 'result') {
          const r = m as any;
          if (r.subtype === 'success' && !r.is_error) {
            return { status: 'succeeded', sessionId, finalText: r.result || finalText, costUsd: r.total_cost_usd, turns: r.num_turns };
          }
          return {
            status: 'failed', sessionId, finalText,
            error: r.subtype === 'success' ? String(r.result ?? 'error') : `${r.subtype}${r.errors?.length ? ': ' + r.errors.join('; ') : ''}`,
            costUsd: r.total_cost_usd, turns: r.num_turns,
          };
        }
      }
      return { status: req.abort.signal.aborted ? 'aborted' : 'failed', sessionId, finalText, error: 'Agent stream ended without a result' };
    } catch (e) {
      if (req.abort.signal.aborted) return { status: 'aborted', sessionId, finalText, error: 'Stopped by emergency stop or cancellation' };
      return { status: 'failed', sessionId, finalText, error: e instanceof Error ? e.message : String(e) };
    }
  }
}
