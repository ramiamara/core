import fs from 'node:fs';
import path from 'node:path';
import { companyRoot } from '../paths.js';
import type { Employee } from '../types.js';

/** What the policy engine knows about the run that issued a tool call. */
export interface PolicyContext {
  employee: Employee;
  /** Task being executed, if any (chat runs have none). */
  taskId: string | null;
  projectId: string | null;
  /** Tasks whose deliverables this employee may read (own, delegated, parent). */
  relatedTaskIds: string[];
}

export type PolicyDecision =
  | { allow: true }
  | { allow: false; reason: string; /** CEO approval could unlock this. */ approvable?: boolean };

/** Paths no agent may read or write, whatever its permissions say. */
const ALWAYS_DENIED: RegExp[] = [
  /(^|\/)\.env(\.|$)/i,
  /(^|\/)secrets?(\/|$)/i,
  /credential/i,
  /\.(pem|key|p12|pfx|keystore)$/i,
  /^database(\/|$)/,
  /^integrations\/credentials(\/|$)/,
  /(^|\/)\.git(\/|$)/,
  /(^|\/)node_modules(\/|$)/,
];

/** Paths no agent may write: identity, permissions, policy, audit and the application itself change only through approvals. */
const WRITE_DENIED: RegExp[] = [
  /^employees\/[^/]+\/(employee\.md|system-prompt\.md|responsibilities\.md|permissions\.json)$/,
  /^employees\/[^/]+\/history(\/|$)/,
  /^company(\/|$)/,
  /^departments\/[^/]+\/department\.json$/,
  /^audit-logs(\/|$)/,
  /^approvals(\/|$)/,
  /^application(\/|$)/,
  /^company\.config\.json$/,
];

/** True when a company-relative path is off-limits to everyone (secrets, database, VCS, dependencies). */
export function isAlwaysDenied(rel: string): boolean {
  return ALWAYS_DENIED.some((r) => r.test(rel));
}

const FILE_TOOLS_READ = new Set(['Read', 'Glob', 'Grep']);
const FILE_TOOLS_WRITE = new Set(['Write', 'Edit', 'MultiEdit', 'NotebookEdit']);
const HARMLESS = new Set(['TodoWrite']);
const SHELL_META = /[;&|`$<>(){}\n\\]/;

export const COMPANY_MCP_PREFIX = 'mcp__company__';

/** Resolve a path for comparison, following symlinks on the existing part so links cannot escape the workspace. */
export function resolveSafe(p: string, cwd: string): string {
  const abs = path.resolve(cwd, p);
  let existing = abs;
  const rest: string[] = [];
  while (!fs.existsSync(existing) && path.dirname(existing) !== existing) {
    rest.unshift(path.basename(existing));
    existing = path.dirname(existing);
  }
  const real = fs.existsSync(existing) ? fs.realpathSync(existing) : existing;
  return path.join(real, ...rest);
}

function relFromRoot(abs: string): string | null {
  const root = fs.realpathSync(companyRoot());
  const rel = path.relative(root, abs);
  if (rel.startsWith('..') || path.isAbsolute(rel)) return null;
  return rel.split(path.sep).join('/');
}

/** Expand permission templates into concrete company-relative roots. */
export function expandRoots(templates: string[], ctx: PolicyContext): string[] {
  const e = ctx.employee;
  const out: string[] = [];
  for (const t of templates) {
    if (t.includes('{task-deliverables}')) {
      if (ctx.taskId) out.push(t.replace('{task-deliverables}', `deliverables/${ctx.taskId}`));
      continue;
    }
    if (t.includes('{related-deliverables}')) {
      for (const id of new Set([...(ctx.taskId ? [ctx.taskId] : []), ...ctx.relatedTaskIds])) out.push(`deliverables/${id}`);
      continue;
    }
    if (t.includes('{project}')) {
      if (ctx.projectId) out.push(t.replace('{project}', `projects/${ctx.projectId}`));
      continue;
    }
    out.push(t.replace('{self}', `employees/${e.id}`).replace('{department}', `departments/${e.department}`));
  }
  return out.map((r) => r.replace(/\/+$/, ''));
}

function under(rel: string, root: string): boolean {
  return root === '' || rel === root || rel.startsWith(root + '/');
}

export function employeeCwd(e: Employee): string {
  return path.join(companyRoot(), 'employees', e.id);
}

export function checkPath(rel: string | null, mode: 'read' | 'write', ctx: PolicyContext): PolicyDecision {
  if (rel === null) return { allow: false, reason: 'Path is outside the company workspace. Agents may not touch files outside ai-company/.' };
  if (ALWAYS_DENIED.some((r) => r.test(rel))) return { allow: false, reason: `Access to "${rel}" is forbidden by company security policy (secrets, database and system files).` };
  if (mode === 'write' && WRITE_DENIED.some((r) => r.test(rel)))
    return { allow: false, reason: `"${rel}" can only change through a CEO-approved request (identity, permissions, policy, audit or application files).`, approvable: true };
  const roots = expandRoots(mode === 'read' ? [...ctx.employee.permissions.filesystem.read, ...ctx.employee.permissions.filesystem.write] : ctx.employee.permissions.filesystem.write, ctx);
  if (roots.some((r) => under(rel, r))) return { allow: true };
  return {
    allow: false,
    reason: `${ctx.employee.title} has no ${mode} access to "${rel}". Allowed ${mode} roots: ${roots.join(', ') || '(none)'}. Use request_permission if you need more.`,
    approvable: true,
  };
}

/** Validate one tool call. Called from the PreToolUse hook for every call the agent makes. */
export function checkToolCall(toolName: string, input: Record<string, unknown>, ctx: PolicyContext): PolicyDecision {
  const perms = ctx.employee.permissions;
  const cwd = employeeCwd(ctx.employee);

  if (toolName.startsWith('mcp__')) {
    if (!toolName.startsWith(COMPANY_MCP_PREFIX)) return { allow: false, reason: `External MCP tool "${toolName}" is not authorised.` };
    const name = toolName.slice(COMPANY_MCP_PREFIX.length);
    if (name === 'open_task') return ctx.taskId === null ? { allow: true } : { allow: false, reason: 'open_task is only for conversations.' };
    return perms.companyTools.includes(name) ? { allow: true } : { allow: false, reason: `Company tool "${name}" is not in your permissions.` };
  }

  if (!perms.tools.includes(toolName)) return { allow: false, reason: `Tool "${toolName}" is not in your permissions.`, approvable: true };
  if (HARMLESS.has(toolName)) return { allow: true };

  if (FILE_TOOLS_READ.has(toolName) || FILE_TOOLS_WRITE.has(toolName)) {
    const mode = FILE_TOOLS_WRITE.has(toolName) ? 'write' : 'read';
    const pattern = typeof input.pattern === 'string' && toolName === 'Glob' ? input.pattern : '';
    const glob = typeof input.glob === 'string' ? input.glob : '';
    for (const g of [pattern, glob]) {
      if (g && (g.includes('..') || path.isAbsolute(g))) return { allow: false, reason: 'Search patterns may not contain ".." or absolute paths; pass a "path" inside your allowed roots instead.' };
    }
    const target = (input.file_path ?? input.notebook_path ?? input.path ?? cwd) as string;
    if (typeof target !== 'string') return { allow: false, reason: 'Missing path.' };
    return checkPath(relFromRoot(resolveSafe(target, cwd)), mode, ctx);
  }

  if (toolName === 'WebSearch') return perms.network.webSearch ? { allow: true } : { allow: false, reason: 'Web search is not in your permissions.', approvable: true };

  if (toolName === 'WebFetch') {
    let host: string;
    try {
      const u = new URL(String(input.url));
      if (!/^https?:$/.test(u.protocol)) return { allow: false, reason: 'Only http(s) URLs may be fetched.' };
      host = u.hostname.toLowerCase();
    } catch {
      return { allow: false, reason: 'Invalid URL.' };
    }
    if (/^(localhost|127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|169\.254\.|\[?::1)/.test(host) || host.endsWith('.local') || host.endsWith('.internal'))
      return { allow: false, reason: 'Fetching local or private-network addresses is forbidden.' };
    const ok = perms.network.fetchDomains.some((d) => d === '*' || host === d || host.endsWith('.' + d));
    return ok ? { allow: true } : { allow: false, reason: `Domain "${host}" is not in your allowed fetch domains.`, approvable: true };
  }

  if (toolName === 'Bash') {
    if (!perms.shell.enabled) return { allow: false, reason: 'Shell access is disabled for your role. Ask for a CEO-approved shell_command if it is essential.', approvable: true };
    const cmd = String(input.command ?? '').trim();
    if (SHELL_META.test(cmd)) return { allow: false, reason: 'Shell metacharacters (; & | ` $ < > ( ) { } \\ newline) are not allowed.' };
    if (!perms.shell.allowedCommandPrefixes.some((p) => cmd === p || cmd.startsWith(p + ' ')))
      return { allow: false, reason: `Command not in your allowed prefixes: ${perms.shell.allowedCommandPrefixes.join(', ')}`, approvable: true };
    if (/(^|\s)(\/|~|\.\.)/.test(cmd.replace(/^\S+/, ''))) return { allow: false, reason: 'Shell arguments may not reference absolute paths, home or parent directories.' };
    return { allow: true };
  }

  return { allow: false, reason: `Tool "${toolName}" is not supported by the company policy engine.` };
}

/** The ceiling HR proposals are validated against: what a new hire may be granted without a special exception. */
export function validateHirePermissions(p: unknown): { ok: boolean; problems: string[]; warnings: string[] } {
  const problems: string[] = [];
  const warnings: string[] = [];
  const perms = p as Partial<{
    tools: string[]; companyTools: string[]; filesystem: { read: string[]; write: string[] }; network: { webSearch: boolean; fetchDomains: string[] }; shell: { enabled: boolean; allowedCommandPrefixes: string[] }; delegation: string;
  }>;
  const knownTools = ['Read', 'Write', 'Edit', 'Glob', 'Grep', 'WebSearch', 'WebFetch', 'Bash', 'TodoWrite'];
  if (!Array.isArray(perms.tools)) problems.push('tools must be an array');
  else for (const t of perms.tools) if (!knownTools.includes(t)) problems.push(`unknown tool ${t}`);
  if (!perms.filesystem || !Array.isArray(perms.filesystem.read) || !Array.isArray(perms.filesystem.write)) problems.push('filesystem.read/write required');
  else {
    for (const r of [...perms.filesystem.read, ...perms.filesystem.write]) {
      if (r.includes('..') || path.isAbsolute(r)) problems.push(`root "${r}" escapes the workspace`);
      if (r === '' || r === '.' || r === '/') problems.push('whole-workspace access is not allowed');
      if (ALWAYS_DENIED.some((x) => x.test(r))) problems.push(`root "${r}" targets protected files`);
    }
    for (const w of perms.filesystem.write) if (WRITE_DENIED.some((x) => x.test(w))) problems.push(`write root "${w}" targets protected files`);
  }
  if (perms.shell?.enabled) warnings.push('shell access requested: needs explicit CEO sign-off and Security review');
  if (perms.network?.fetchDomains?.includes('*')) warnings.push('unrestricted web fetch requested');
  if (!perms.shell || !perms.network || !Array.isArray(perms.companyTools)) problems.push('shell, network and companyTools are required');
  if (!['none', 'direct-reports', 'subtree', 'department-managers'].includes(String(perms.delegation))) problems.push('invalid delegation scope');
  return { ok: problems.length === 0, problems, warnings };
}
