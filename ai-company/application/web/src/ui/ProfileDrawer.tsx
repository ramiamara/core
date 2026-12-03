import { useCallback, useEffect, useRef, useState } from 'react';
import { api, dmChannel, type EmployeeDetail, type Task } from '../api';
import { STATE_META } from '../office/Avatar';
import { deptColor } from '../office/layout';
import { useCompany } from '../store';
import { Conversation, timeAgo } from './SidePanel';

const STATUS_TONE: Record<string, string> = {
  done: 'bg-emerald-500/20 text-emerald-300', review: 'bg-sky-500/20 text-sky-300', failed: 'bg-red-500/20 text-red-300', blocked: 'bg-red-500/20 text-red-300',
  in_progress: 'bg-blue-500/20 text-blue-300', waiting_children: 'bg-violet-500/20 text-violet-300', waiting_approval: 'bg-amber-500/20 text-amber-300',
  ready: 'bg-slate-500/20 text-slate-300', pending: 'bg-slate-500/20 text-slate-400', cancelled: 'bg-slate-700/40 text-slate-500',
};

type Tab = 'overview' | 'chat' | 'tasks' | 'memory' | 'permissions';

export function ProfileDrawer() {
  const selected = useCompany((s) => s.selected);
  const select = useCompany((s) => s.select);
  const feedHead = useCompany((s) => s.feed[0]?.id);
  const liveState = useCompany((s) => (selected ? s.states[selected] : undefined));
  const [detail, setDetail] = useState<EmployeeDetail | null>(null);
  const [tab, setTab] = useState<Tab>('overview');

  const load = useCallback(async () => {
    if (!selected) return;
    setDetail(await api<EmployeeDetail>(`/employees/${selected}`));
  }, [selected]);

  useEffect(() => {
    setDetail(null);
    setTab('overview');
    void load();
  }, [selected, load]);
  // Refresh when company events arrive (debounced).
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    if (!selected) return;
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => void load(), 700);
  }, [feedHead, selected, load]);

  if (!selected) return null;
  const e = detail;
  const state = liveState?.state ?? e?.state.state ?? 'idle';
  const meta = STATE_META[state];
  const managerName = e?.manager === 'ceo' ? 'CEO' : useCompany.getState().employees.find((x) => x.id === e?.manager)?.name ?? e?.manager;
  const OPEN = ['in_progress', 'waiting_children', 'waiting_approval', 'blocked', 'review', 'ready'];
  const current = e?.tasks.find((t) => t.id === liveState?.currentTaskId) ?? e?.tasks.find((t) => OPEN.includes(t.status));

  return (
    <div className="glass pointer-events-auto absolute bottom-3 left-3 top-[92px] z-30 flex w-[430px] flex-col rounded-2xl shadow-2xl">
      <div className="flex items-start gap-3 border-b border-slate-700/60 p-4">
        <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full text-lg font-bold" style={{ background: e?.appearance.color ?? '#334155', color: e?.appearance.accent ?? '#fff' }}>
          {e?.name.split(' ').map((p) => p[0]).join('').slice(0, 2)}
        </div>
        <div className="min-w-0 flex-1">
          <div className="truncate text-lg font-bold leading-tight">{e?.name ?? '…'}</div>
          <div className="truncate text-sm text-slate-300">{e?.title}</div>
          <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[11px]">
            {e && <span className="rounded-full px-2 py-0.5 font-semibold text-slate-950" style={{ background: deptColor(e.department) }}>{e.department}</span>}
            <span className="rounded-full px-2 py-0.5 font-semibold" style={{ border: `1px solid ${meta.color}`, color: meta.color }}>{meta.icon} {meta.label}</span>
            {managerName && <span className="text-slate-400">reports to {managerName}</span>}
          </div>
          {liveState?.detail && state !== 'idle' && <div className="mt-1 truncate font-mono text-[11px] text-slate-400">↳ {liveState.detail}</div>}
        </div>
        <button onClick={() => select(null)} className="rounded-lg px-2 text-xl text-slate-400 hover:text-white">×</button>
      </div>
      <div className="flex gap-1 border-b border-slate-700/60 px-2 py-1.5">
        {(['overview', 'chat', 'tasks', 'memory', 'permissions'] as Tab[]).map((t) => (
          <button key={t} onClick={() => setTab(t)} className={`flex-1 rounded-lg py-1 text-[11px] font-semibold capitalize ${tab === t ? 'bg-slate-700/70 text-white' : 'text-slate-400 hover:text-slate-200'}`}>
            {t}
          </button>
        ))}
      </div>
      {!e ? (
        <div className="p-6 text-sm text-slate-400">Loading…</div>
      ) : tab === 'chat' ? (
        <Conversation channelId={dmChannel(e.id)} endpoint={`/chat/${e.id}`} placeholder={`Message ${e.name.split(' ')[0]}… (Enter to send)`} />
      ) : (
        <div className="scroll-thin flex-1 overflow-y-auto p-4 text-sm">
          {tab === 'overview' && <Overview e={e} current={current} onAssigned={load} />}
          {tab === 'tasks' && <TaskList tasks={e.tasks} />}
          {tab === 'memory' && <MemoryTab e={e} />}
          {tab === 'permissions' && <Permissions e={e} />}
        </div>
      )}
    </div>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="mb-4">
      <div className="mb-1.5 text-[10px] font-bold uppercase tracking-wider text-slate-400">{title}</div>
      {children}
    </div>
  );
}

function Overview({ e, current, onAssigned }: { e: EmployeeDetail; current?: Task; onAssigned: () => void }) {
  const p = e.performance;
  const pct = (v: number | null | undefined) => (v === null || v === undefined ? '—' : `${Math.round(v * 100)}%`);
  return (
    <>
      <Section title="Current / latest open task">
        {current ? (
          <div className="rounded-lg bg-slate-800/60 p-2.5">
            <div className="font-semibold">{current.title}</div>
            <div className="mt-1 h-1.5 overflow-hidden rounded bg-slate-700">
              <div className="h-full bg-sky-400 transition-all" style={{ width: `${current.progress}%` }} />
            </div>
            <div className="mt-1 text-[11px] text-slate-400">{current.status.replace('_', ' ')} · attempt {current.attempts}/{current.maxAttempts}{current.dueAt ? ` · due ${new Date(current.dueAt).toLocaleString()}` : ''}</div>
            {current.failureReason && <div className="mt-2 whitespace-pre-wrap rounded bg-red-950/40 p-2 text-[12px] text-red-200">{current.failureReason}</div>}
            {['review', 'blocked', 'failed'].includes(current.status) && <div className="mt-2"><ReviewActions task={current} /></div>}
          </div>
        ) : (
          <div className="text-slate-500">No task running.</div>
        )}
      </Section>
      <Section title="Role">
        <p className="text-slate-200">{e.description}</p>
      </Section>
      <Section title="Performance (recorded data)">
        <div className="grid grid-cols-4 gap-2 text-center">
          {[
            ['Tasks', p?.tasksTotal ?? 0], ['Done', p?.done ?? 0], ['Success', pct(p?.successRate)], ['On time', pct(p?.onTimeRate)],
            ['Failed', p?.failed ?? 0], ['Blocked', p?.blocked ?? 0], ['Runs', p?.runs ?? 0], ['AI spend', `$${(p?.aiSpendUsd ?? 0).toFixed(2)}`],
          ].map(([k, v]) => (
            <div key={k as string} className="rounded-lg bg-slate-800/60 py-1.5">
              <div className="font-bold">{v}</div>
              <div className="text-[9px] uppercase text-slate-400">{k}</div>
            </div>
          ))}
        </div>
      </Section>
      <Section title="KPIs">
        <ul className="list-disc space-y-0.5 pl-4 text-slate-300">{e.kpis.map((k) => <li key={k}>{k}</li>)}</ul>
      </Section>
      <Section title="Assign a task">
        <AssignTask employeeId={e.id} onDone={onAssigned} />
      </Section>
    </>
  );
}

function AssignTask({ employeeId, onDone }: { employeeId: string; onDone: () => void }) {
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [deliverable, setDeliverable] = useState('');
  const [priority, setPriority] = useState('normal');
  const [due, setDue] = useState('');
  const [msg, setMsg] = useState<string | null>(null);
  return (
    <form
      className="space-y-2"
      onSubmit={async (ev) => {
        ev.preventDefault();
        try {
          const t = await api<Task>('/tasks', {
            method: 'POST',
            body: { assignee: employeeId, title, description, expectedDeliverable: deliverable, priority, dueAt: due ? new Date(due).toISOString() : null },
          });
          setMsg(`Assigned (${t.id}). The agent starts as soon as it is free.`);
          setTitle(''); setDescription(''); setDeliverable(''); setDue('');
          onDone();
        } catch (e) {
          setMsg((e as Error).message);
        }
      }}
    >
      <input required minLength={3} value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Title" className="w-full rounded-lg border border-slate-700 bg-slate-900/80 px-2.5 py-1.5 outline-none focus:border-sky-400" />
      <textarea required minLength={3} value={description} onChange={(e) => setDescription(e.target.value)} rows={3} placeholder="Brief: context, objective, constraints" className="w-full resize-none rounded-lg border border-slate-700 bg-slate-900/80 px-2.5 py-1.5 outline-none focus:border-sky-400" />
      <input value={deliverable} onChange={(e) => setDeliverable(e.target.value)} placeholder="Expected deliverable (e.g. strategy.md)" className="w-full rounded-lg border border-slate-700 bg-slate-900/80 px-2.5 py-1.5 outline-none focus:border-sky-400" />
      <div className="flex gap-2">
        <select value={priority} onChange={(e) => setPriority(e.target.value)} className="rounded-lg border border-slate-700 bg-slate-900/80 px-2 py-1.5">
          {['low', 'normal', 'high', 'urgent'].map((p) => <option key={p}>{p}</option>)}
        </select>
        <input type="datetime-local" value={due} onChange={(e) => setDue(e.target.value)} className="flex-1 rounded-lg border border-slate-700 bg-slate-900/80 px-2 py-1.5 text-slate-300" />
      </div>
      <button className="w-full rounded-lg bg-amber-500 py-1.5 font-semibold text-slate-950 hover:bg-amber-400">Assign task</button>
      {msg && <div className="text-xs text-slate-300">{msg}</div>}
    </form>
  );
}

function TaskList({ tasks }: { tasks: Task[] }) {
  const [open, setOpen] = useState<string | null>(null);
  if (!tasks.length) return <div className="text-slate-500">No tasks yet.</div>;
  return (
    <div className="space-y-2">
      {tasks.map((t) => (
        <div key={t.id} className="rounded-lg bg-slate-800/50 p-2.5">
          <button className="flex w-full items-start gap-2 text-left" onClick={() => setOpen(open === t.id ? null : t.id)}>
            <span className={`shrink-0 rounded px-1.5 py-0.5 text-[10px] font-bold uppercase ${STATUS_TONE[t.status] ?? ''}`}>{t.status.replace('_', ' ')}</span>
            <span className="flex-1 font-medium leading-snug">{t.title}</span>
            <span className="text-[10px] text-slate-500">{timeAgo(t.createdAt)}</span>
          </button>
          {open === t.id && (
            <div className="mt-2 space-y-2 text-[12.5px] text-slate-300">
              <div className="text-[11px] text-slate-500">{t.id} · from {t.createdBy}{t.parentId ? ` · sub-task of ${t.parentId}` : ''} · {t.priority}</div>
              <div className="whitespace-pre-wrap">{t.description.slice(0, 800)}</div>
              {t.resultSummary && <div className="rounded bg-emerald-950/40 p-2 text-emerald-200">{t.resultSummary}</div>}
              {t.failureReason && <div className="rounded bg-red-950/40 p-2 text-red-200">{t.failureReason}</div>}
              {t.deliverables.map((d) => <DeliverableLink key={d} path={d} />)}
              {['review', 'blocked', 'failed'].includes(t.status) && <ReviewActions task={t} />}
            </div>
          )}
        </div>
      ))}
    </div>
  );
}

function ReviewActions({ task }: { task: Task }) {
  const [feedback, setFeedback] = useState('');
  const [done, setDone] = useState<string | null>(null);
  if (done) return <div className="text-xs text-sky-300">{done}</div>;
  const review = task.status === 'review';
  return (
    <div className={`space-y-1.5 rounded-lg border p-2 ${review ? 'border-sky-700/50' : 'border-red-700/50'}`}>
      <div className={`text-[11px] font-semibold ${review ? 'text-sky-300' : 'text-red-300'}`}>
        {review ? 'Awaiting your review' : task.status === 'blocked' ? 'Blocked: answer what the employee needs and the task resumes' : 'Failed: give guidance to retry'}
      </div>
      <textarea value={feedback} onChange={(e) => setFeedback(e.target.value)} rows={review ? 2 : 4} placeholder={review ? 'Feedback (for changes)' : 'Your answer / guidance'} className="w-full resize-none rounded border border-slate-700 bg-slate-900 px-2 py-1 text-xs" />
      <div className="flex gap-2">
        {review && <button onClick={async () => { await api(`/tasks/${task.id}/accept`, { method: 'POST', body: {} }); setDone('Accepted.'); }} className="flex-1 rounded bg-emerald-500 py-1 text-xs font-bold text-slate-950">Accept</button>}
        <button disabled={feedback.trim().length < 3} onClick={async () => { await api(`/tasks/${task.id}/revise`, { method: 'POST', body: { feedback } }); setDone(review ? 'Sent back with your feedback.' : 'Sent. The task is queued again with your answer.'); }} className="flex-1 rounded bg-slate-700 py-1 text-xs font-bold disabled:opacity-40">{review ? 'Request changes' : 'Send & resume'}</button>
      </div>
    </div>
  );
}

export function DeliverableLink({ path }: { path: string }) {
  const [content, setContent] = useState<string | null>(null);
  return (
    <div>
      <button className="font-mono text-[11px] text-sky-400 hover:underline" onClick={async () => setContent(content === null ? (await api<{ content: string }>(`/files?path=${encodeURIComponent(path)}`)).content : null)}>
        📄 {path}
      </button>
      {content !== null && <pre className="mt-1 max-h-80 overflow-auto whitespace-pre-wrap rounded bg-slate-950/80 p-2 text-[11.5px] text-slate-200">{content}</pre>}
    </div>
  );
}

function MemoryTab({ e }: { e: EmployeeDetail }) {
  const [open, setOpen] = useState<{ name: string; content: string } | null>(null);
  return (
    <>
      <Section title="Skills">
        <div className="flex flex-wrap gap-1.5">{e.skills.map((s) => <span key={s} className="rounded-full bg-slate-800 px-2 py-0.5 text-[11px]">{s}</span>)}</div>
      </Section>
      <Section title={`Private memory (${e.memory.length})`}>
        {e.memory.length === 0 && <div className="text-slate-500">No memories saved yet.</div>}
        {e.memory.map((m) => (
          <button key={m.name} className="mb-1 block w-full rounded-lg bg-slate-800/50 p-2 text-left hover:bg-slate-800" onClick={async () => setOpen({ name: m.name, content: (await api<{ content: string }>(`/employees/${e.id}/memory/${m.name}`)).content })}>
            <div className="font-mono text-[11px] text-sky-300">{m.name}</div>
            <div className="truncate text-[12px] text-slate-300">{m.firstLine}</div>
          </button>
        ))}
        {open && <pre className="mt-2 whitespace-pre-wrap rounded bg-slate-950/80 p-2 text-[11.5px]">{open.content}</pre>}
      </Section>
      <Section title="Recent runs (real Claude sessions)">
        {e.runs.length === 0 && <div className="text-slate-500">No runs yet.</div>}
        {e.runs.slice(0, 12).map((r) => (
          <div key={r.id} className="flex items-center gap-2 text-[11.5px] text-slate-300">
            <span className={r.status === 'succeeded' ? 'text-emerald-400' : r.status === 'running' ? 'text-sky-400' : 'text-red-400'}>●</span>
            <span>{r.kind}</span>
            <span className="text-slate-500">{timeAgo(r.started_at)}</span>
            <span className="ml-auto text-slate-400">{r.turns ?? '—'} turns · ${(r.cost_usd ?? 0).toFixed(3)}</span>
          </div>
        ))}
      </Section>
    </>
  );
}

function Permissions({ e }: { e: EmployeeDetail }) {
  const p = e.permissions;
  const Row = ({ k, v }: { k: string; v: React.ReactNode }) => (
    <div className="flex gap-2 border-b border-slate-800 py-1.5"><div className="w-28 shrink-0 text-slate-400">{k}</div><div className="flex-1 break-words">{v}</div></div>
  );
  const chips = (xs: string[]) => (xs.length ? <div className="flex flex-wrap gap-1">{xs.map((x) => <span key={x} className="rounded bg-slate-800 px-1.5 py-0.5 font-mono text-[10.5px]">{x}</span>)}</div> : <span className="text-slate-500">none</span>);
  return (
    <>
      <div className="mb-3 rounded-lg bg-slate-800/50 p-2 text-[12px] text-slate-300">Enforced by the backend on every tool call. Changes only through a Security-reviewed request that you approve.</div>
      <Row k="Built-in tools" v={chips(p.tools)} />
      <Row k="Company tools" v={chips(p.companyTools)} />
      <Row k="Read" v={chips(p.filesystem.read)} />
      <Row k="Write" v={chips(p.filesystem.write)} />
      <Row k="Web search" v={p.network.webSearch ? 'yes' : 'no'} />
      <Row k="Fetch domains" v={chips(p.network.fetchDomains)} />
      <Row k="Shell" v={p.shell.enabled ? chips(p.shell.allowedCommandPrefixes) : 'disabled'} />
      <Row k="Delegation" v={p.delegation} />
    </>
  );
}
