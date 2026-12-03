import fs from 'node:fs';
import path from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import { companyPath } from '../src/paths.js';
import { Registry } from '../src/registry.js';
import { checkToolCall, type PolicyContext } from '../src/security/policy.js';
import { freshWorkspace } from './helpers.js';

let reg: Registry;
const ctx = (id: string, taskId: string | null = 'task_abc', extra: Partial<PolicyContext> = {}): PolicyContext => ({ employee: reg.require(id), taskId, projectId: null, relatedTaskIds: [], ...extra });

beforeEach(() => {
  freshWorkspace();
  reg = new Registry();
  reg.reload();
});

describe('policy engine (validates every tool call)', () => {
  it('lets the copywriter write its own deliverables and memory', () => {
    expect(checkToolCall('Write', { file_path: companyPath('deliverables', 'task_abc', 'copy.md') }, ctx('copywriter')).allow).toBe(true);
    expect(checkToolCall('Write', { file_path: 'memory/voice.md' }, ctx('copywriter')).allow).toBe(true);
  });

  it('blocks reading another employee\'s memory', () => {
    const d = checkToolCall('Read', { file_path: companyPath('employees', 'cfo', 'memory', 'x.md') }, ctx('copywriter'));
    expect(d.allow).toBe(false);
  });

  it('blocks writing outside the current task\'s deliverables', () => {
    expect(checkToolCall('Write', { file_path: companyPath('deliverables', 'task_other', 'x.md') }, ctx('copywriter')).allow).toBe(false);
  });

  it('never allows self-escalation through permissions.json, even for the HR manager', () => {
    for (const id of ['copywriter', 'hr-manager', 'general-manager']) {
      const d = checkToolCall('Write', { file_path: companyPath('employees', id, 'permissions.json') }, ctx(id));
      expect(d.allow).toBe(false);
    }
    expect(checkToolCall('Edit', { file_path: companyPath('company', 'policies.md') }, ctx('general-manager')).allow).toBe(false);
  });

  it('blocks secrets, the database and paths outside the workspace', () => {
    expect(checkToolCall('Read', { file_path: companyPath('database', 'ceo-token') }, ctx('general-manager')).allow).toBe(false);
    expect(checkToolCall('Read', { file_path: companyPath('shared-knowledge', '.env') }, ctx('copywriter')).allow).toBe(false);
    expect(checkToolCall('Read', { file_path: '/etc/passwd' }, ctx('copywriter')).allow).toBe(false);
    expect(checkToolCall('Read', { file_path: '../../../../../etc/hosts' }, ctx('copywriter')).allow).toBe(false);
    expect(checkToolCall('Glob', { pattern: '../**/*.md' }, ctx('copywriter')).allow).toBe(false);
  });

  it('follows symlinks so a link cannot escape the workspace', () => {
    const link = companyPath('employees', 'copywriter', 'memory', 'escape');
    fs.symlinkSync('/etc', link);
    expect(checkToolCall('Read', { file_path: path.join(link, 'hostname') }, ctx('copywriter')).allow).toBe(false);
  });

  it('denies shell by default and enforces the DevOps allowlist', () => {
    expect(checkToolCall('Bash', { command: 'ls' }, ctx('senior-developer')).allow).toBe(false);
    expect(checkToolCall('Bash', { command: 'git status' }, ctx('devops-engineer')).allow).toBe(true);
    expect(checkToolCall('Bash', { command: 'git status; rm -rf /' }, ctx('devops-engineer')).allow).toBe(false);
    expect(checkToolCall('Bash', { command: 'curl http://evil' }, ctx('devops-engineer')).allow).toBe(false);
  });

  it('restricts web access per role and blocks private networks', () => {
    expect(checkToolCall('WebFetch', { url: 'https://example.com' }, ctx('copywriter')).allow).toBe(false);
    expect(checkToolCall('WebFetch', { url: 'https://example.com/a' }, ctx('media-buyer')).allow).toBe(true);
    expect(checkToolCall('WebFetch', { url: 'http://127.0.0.1:4870/api/approvals' }, ctx('media-buyer')).allow).toBe(false);
    expect(checkToolCall('WebFetch', { url: 'https://react.dev/learn' }, ctx('senior-developer')).allow).toBe(true);
    expect(checkToolCall('WebFetch', { url: 'https://random.io' }, ctx('senior-developer')).allow).toBe(false);
  });

  it('only exposes company tools listed in permissions', () => {
    expect(checkToolCall('mcp__company__propose_hire', {}, ctx('copywriter')).allow).toBe(false);
    expect(checkToolCall('mcp__company__propose_hire', {}, ctx('hr-manager')).allow).toBe(true);
    expect(checkToolCall('mcp__company__delegate_task', {}, ctx('copywriter')).allow).toBe(false);
    expect(checkToolCall('mcp__other__anything', {}, ctx('general-manager')).allow).toBe(false);
    expect(checkToolCall('mcp__company__open_task', {}, ctx('copywriter', null)).allow).toBe(true);
    expect(checkToolCall('mcp__company__open_task', {}, ctx('copywriter', 'task_x')).allow).toBe(false);
  });

  it('enforces the delegation hierarchy', () => {
    expect(reg.canDelegate('general-manager', 'marketing-manager')).toBe(true);
    expect(reg.canDelegate('marketing-manager', 'copywriter')).toBe(true);
    expect(reg.canDelegate('marketing-manager', 'senior-developer')).toBe(false);
    expect(reg.canDelegate('copywriter', 'media-buyer')).toBe(false);
    expect(reg.canDelegate('cto', 'devops-engineer')).toBe(true);
  });
});
