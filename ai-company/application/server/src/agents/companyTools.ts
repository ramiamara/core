import { createSdkMcpServer, tool } from '@anthropic-ai/claude-agent-sdk';
import { z } from 'zod';
import { ActionError, type CompanyActions, type RunContext } from '../actions.js';

const ok = (text: string) => ({ content: [{ type: 'text' as const, text }] });
const err = (text: string) => ({ content: [{ type: 'text' as const, text }], isError: true });

function wrap<A>(fn: (args: A) => string | unknown) {
  return async (args: A) => {
    try {
      const r = fn(args);
      return ok(typeof r === 'string' ? r : JSON.stringify(r, null, 2));
    } catch (e) {
      return err(e instanceof ActionError || e instanceof Error ? e.message : String(e));
    }
  };
}

const approvalKinds = ['email_send', 'financial_transaction', 'ad_campaign', 'external_publish', 'strategic_decision', 'tool_access', 'shell_command', 'other'] as const;

const permissionsShape = z.object({
  tools: z.array(z.string()),
  companyTools: z.array(z.string()),
  filesystem: z.object({ read: z.array(z.string()), write: z.array(z.string()) }),
  network: z.object({ webSearch: z.boolean(), fetchDomains: z.array(z.string()) }),
  shell: z.object({ enabled: z.boolean(), allowedCommandPrefixes: z.array(z.string()) }),
  delegation: z.enum(['none', 'direct-reports', 'subtree', 'department-managers']),
});

/** All company tools. Each employee only receives the subset listed in permissions.json → companyTools. */
export function buildCompanyTools(actions: CompanyActions, ctx: RunContext) {
  return {
    report_progress: tool('report_progress', 'Report progress on your current task (shown live to the CEO).', { message: z.string(), percent: z.number().min(0).max(100).optional() },
      wrap((a) => actions.reportProgress(ctx, a.message, a.percent))),
    complete_task: tool('complete_task', 'Complete your current task. Deliverables must be real, non-empty files you wrote in deliverables/<task-id>/. Completion is verified by the backend.',
      { summary: z.string().describe('What you did and the outcome'), deliverables: z.array(z.string()).min(1).describe('File paths inside deliverables/<task-id>/') },
      wrap((a) => actions.completeTask(ctx, a.summary, a.deliverables))),
    fail_task: tool('fail_task', 'Report honestly that you cannot complete the task, with the reason.', { reason: z.string() }, wrap((a) => actions.failTask(ctx, a.reason))),
    block_task: tool('block_task', 'Report a blocker that someone else must resolve (missing input, access, decision). Notifies your manager.', { reason: z.string() },
      wrap((a) => actions.blockTask(ctx, a.reason))),
    delegate_task: tool('delegate_task', 'Delegate a sub-task to someone in your delegation scope. You will be resumed to review once all delegated work is finished.', {
      assignee: z.string().describe('Employee id'), title: z.string(), description: z.string().describe('Full brief: context, requirements, constraints'),
      deliverable: z.string().describe('Exact expected deliverable'), priority: z.enum(['low', 'normal', 'high', 'urgent']).optional(),
      dueInHours: z.number().positive().optional(), dependsOn: z.array(z.string()).optional().describe('Task ids that must finish first'),
    }, wrap((a) => actions.delegateTask(ctx, a))),
    open_task: tool('open_task', 'Conversation only: register the CEO\'s request as a tracked task assigned to you. You will execute it (and delegate parts) as a task.', {
      title: z.string(), description: z.string().describe('Your understanding of the request and plan'), deliverable: z.string(),
      priority: z.enum(['low', 'normal', 'high', 'urgent']).optional(), dueInHours: z.number().positive().optional(),
    }, wrap((a) => actions.openTask(ctx, a))),
    request_revision: tool('request_revision', 'Send a delegated sub-task back to its owner with feedback.', { taskId: z.string(), feedback: z.string() },
      wrap((a) => actions.requestRevision(ctx, a.taskId, a.feedback))),
    read_task: tool('read_task', 'Read a task you own, delegated, or depend on (status, summary, deliverables).', { taskId: z.string() }, wrap((a) => actions.readTask(ctx, a.taskId))),
    list_tasks: tool('list_tasks', 'List your tasks, or your whole team\'s.', { scope: z.enum(['mine', 'team']) }, wrap((a) => actions.listTasks(ctx, a.scope))),
    send_message: tool('send_message', 'Message a colleague (employee id), "ceo", your department ("dept:<id>") or, for the General Manager only, "company".', { to: z.string(), text: z.string() },
      wrap((a) => actions.sendMessage(ctx, a.to, a.text))),
    list_colleagues: tool('list_colleagues', 'Company directory: ids, names, titles, departments, managers.', {}, wrap(() => actions.listColleagues())),
    request_approval: tool('request_approval', 'Ask the CEO to approve a sensitive action BEFORE doing it (emails, spending, campaigns, publishing, strategic decisions).', {
      kind: z.enum(approvalKinds), title: z.string(), context: z.string().describe('Why, and the information the CEO needs'),
      consequences: z.string().describe('What will happen if approved'), payload: z.record(z.string(), z.unknown()).optional(),
    }, wrap((a) => actions.requestApproval(ctx, a))),
    request_permission: tool('request_permission', 'Request additional permissions for yourself. Reviewed by Security, decided by the CEO. You can never grant yourself access.', {
      tools: z.array(z.string()).optional(), read: z.array(z.string()).optional(), write: z.array(z.string()).optional(),
      fetchDomains: z.array(z.string()).optional(), webSearch: z.boolean().optional(), justification: z.string(),
    }, wrap((a) => actions.requestPermission(ctx, a, a.justification))),
    memory_list: tool('memory_list', 'List your private memories.', {}, wrap(() => actions.memoryList(ctx))),
    memory_read: tool('memory_read', 'Read one of your memories.', { name: z.string() }, wrap((a) => actions.memoryRead(ctx, a.name))),
    memory_write: tool('memory_write', 'Save a durable memory (facts, preferences, decisions, lessons). One topic per name.', {
      name: z.string(), content: z.string(), mode: z.enum(['replace', 'append']).optional(),
    }, wrap((a) => actions.memoryWrite(ctx, a.name, a.content, a.mode ?? 'replace'))),
    create_project: tool('create_project', 'Create a project folder that groups related tasks.', { name: z.string(), description: z.string() },
      wrap((a) => actions.createProject(ctx, a.name, a.description))),
    propose_hire: tool('propose_hire', 'HR: submit a recruitment proposal (full employee configuration) for Security review and CEO approval.', {
      profile: z.object({
        id: z.string().describe('kebab-case id, e.g. legal-specialist'), name: z.string(), title: z.string(), department: z.string(), manager: z.string(),
        kpis: z.array(z.string()), skills: z.array(z.string()), description: z.string().describe('Job description (markdown)'),
        appearance: z.object({ color: z.string(), accent: z.string() }).optional(), model: z.string().optional(),
      }),
      responsibilities: z.array(z.string()), systemPrompt: z.string(), permissions: permissionsShape,
      newDepartment: z.object({ id: z.string(), name: z.string(), description: z.string(), manager: z.string().nullable(), zone: z.string() }).optional(),
      justification: z.string(),
    }, wrap((a) => { const { justification, ...p } = a; return actions.proposeHire(ctx, p, justification); })),
    propose_department: tool('propose_department', 'Propose a new department for CEO approval.', {
      id: z.string(), name: z.string(), description: z.string(), manager: z.string().nullable(), zone: z.string(), justification: z.string(),
    }, wrap((a) => { const { justification, ...d } = a; return actions.proposeDepartment(ctx, d, justification); })),
    submit_security_review: tool('submit_security_review', 'Security: record your recommendation on a pending approval. Advisory; the CEO decides.', {
      approvalId: z.string(), recommendation: z.enum(['approve', 'approve-with-changes', 'reject']), notes: z.string(),
    }, wrap((a) => actions.submitSecurityReview(ctx, a.approvalId, a.recommendation, a.notes))),
  };
}

export type CompanyToolName = keyof ReturnType<typeof buildCompanyTools>;

export function companyMcpServer(actions: CompanyActions, ctx: RunContext, allowed: string[]) {
  const all = buildCompanyTools(actions, ctx);
  const isChat = !ctx.taskId;
  const tools = Object.entries(all)
    .filter(([name]) => (name === 'open_task' ? isChat : allowed.includes(name)))
    .map(([, t]) => t);
  return { server: createSdkMcpServer({ name: 'company', version: '1.0.0', tools }), names: tools.map((t) => `mcp__company__${t.name}`) };
}
