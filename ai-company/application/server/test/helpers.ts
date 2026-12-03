import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { AgentProvider, AgentRunRequest, AgentRunResult } from '../src/agents/provider.js';
import { Company } from '../src/company.js';
import { DEFAULT_CONFIG } from '../src/config.js';
import { checkToolCall } from '../src/security/policy.js';
import { companyPath } from '../src/paths.js';

const serverDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
let template: string | null = null;

/** Fresh, seeded company workspace in a temp dir; sets AICO_ROOT for this test. */
export function freshWorkspace(): string {
  if (!template) {
    template = fs.mkdtempSync(path.join(os.tmpdir(), 'aico-template-'));
    const r = spawnSync(process.execPath, ['--import', 'tsx', 'scripts/seed.ts'], { cwd: serverDir, env: { ...process.env, AICO_ROOT: template }, encoding: 'utf8' });
    if (r.status !== 0) throw new Error(`seed failed: ${r.stderr}`);
  }
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aico-test-'));
  fs.cpSync(template, dir, { recursive: true });
  process.env.AICO_ROOT = dir;
  return dir;
}

export type Script = (req: AgentRunRequest, h: ScriptHelpers) => Promise<Partial<AgentRunResult> | void> | Partial<AgentRunResult> | void;

export interface ScriptHelpers {
  /** Simulates a built-in tool call: goes through the same policy check as the real PreToolUse hook. */
  tool(name: string, input: Record<string, unknown>): { allowed: boolean; reason?: string };
  writeDeliverable(file: string, content: string): string;
}

/**
 * TEST-ONLY provider. Plays the role of the model with a deterministic script per employee so the
 * orchestration (delegation, review, approvals, recovery) can be verified. Never used by the server.
 */
export class ScriptedProvider implements AgentProvider {
  readonly name = 'scripted-test';
  calls: { employee: string; taskId: string | null; prompt: string; resume: string | null }[] = [];
  constructor(private scripts: Record<string, Script>) {}

  async run(req: AgentRunRequest): Promise<AgentRunResult> {
    this.calls.push({ employee: req.employee.id, taskId: req.ctx.taskId, prompt: req.prompt, resume: req.resumeSessionId });
    const sessionId = req.resumeSessionId ?? `sess-${req.employee.id}-${this.calls.length}`;
    req.onEvent({ type: 'session', sessionId });
    const h: ScriptHelpers = {
      tool: (name, input) => {
        req.onEvent({ type: 'tool_call', id: `t${Date.now()}`, name, input });
        const d = checkToolCall(name, input, req.policy);
        if (!d.allow) req.onEvent({ type: 'policy_denied', name, reason: d.reason });
        if (d.allow && name === 'Write') {
          fs.mkdirSync(path.dirname(String(input.file_path)), { recursive: true });
          fs.writeFileSync(String(input.file_path), String(input.content));
        }
        return d.allow ? { allowed: true } : { allowed: false, reason: d.reason };
      },
      writeDeliverable: (file, content) => {
        const p = companyPath('deliverables', req.ctx.taskId!, file);
        const r = h.tool('Write', { file_path: p, content });
        if (!r.allowed) throw new Error(r.reason);
        return file;
      },
    };
    const script = this.scripts[req.employee.id];
    if (!script) return { status: 'succeeded', sessionId, finalText: 'no script' };
    const out = (await script(req, h)) ?? {};
    return { status: 'succeeded', sessionId, finalText: 'ok', costUsd: 0, turns: 1, ...out };
  }
}

export function testCompany(provider: AgentProvider): Company {
  return new Company({
    dbFile: path.join(companyPath('database'), 'test.db'),
    provider,
    config: { ...DEFAULT_CONFIG, runtime: { ...DEFAULT_CONFIG.runtime, retryBackoffSeconds: 0, maxConcurrentAgents: 4 } },
  });
}
