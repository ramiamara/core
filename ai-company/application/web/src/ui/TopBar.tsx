import { useState } from 'react';
import { api, clearToken, setToken } from '../api';
import { STATE_META } from '../office/Avatar';
import { useCompany } from '../store';

export function Login({ onDone, error }: { onDone: () => void; error?: string }) {
  const [value, setValue] = useState('');
  return (
    <div className="flex h-full items-center justify-center bg-[radial-gradient(ellipse_at_top,#1e293b,#020617)]">
      <form
        className="glass w-[420px] rounded-2xl p-8 shadow-2xl"
        onSubmit={(e) => {
          e.preventDefault();
          setToken(value);
          onDone();
        }}
      >
        <div className="mb-1 text-xs font-semibold uppercase tracking-[0.2em] text-amber-400">AI Company OS</div>
        <h1 className="mb-2 text-2xl font-bold">CEO sign-in</h1>
        <p className="mb-5 text-sm text-slate-400">
          Paste the CEO token from <code className="rounded bg-slate-800 px-1">ai-company/database/ceo-token</code>. It is stored only in this browser.
        </p>
        <input
          autoFocus
          type="password"
          value={value}
          onChange={(e) => setValue(e.target.value)}
          className="mb-3 w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 font-mono text-sm outline-none focus:border-amber-400"
          placeholder="CEO token"
        />
        {error && <div className="mb-3 text-sm text-red-400">{error}</div>}
        <button className="w-full rounded-lg bg-amber-500 py-2 font-semibold text-slate-950 hover:bg-amber-400">Enter headquarters</button>
      </form>
    </div>
  );
}

function Stat({ label, value, tone = 'text-slate-100', title }: { label: string; value: string | number; tone?: string; title?: string }) {
  return (
    <div className="px-3 text-center" title={title}>
      <div className={`text-lg font-bold leading-tight ${tone}`}>{value}</div>
      <div className="whitespace-nowrap text-[10px] uppercase tracking-wider text-slate-400">{label}</div>
    </div>
  );
}

export function TopBar() {
  const o = useCompany((s) => s.overview);
  const connected = useCompany((s) => s.connected);
  const [busy, setBusy] = useState(false);
  if (!o) return null;
  const t = o.tasks;
  const inProgress = (t.in_progress ?? 0) + (t.waiting_children ?? 0);

  const toggleHalt = async () => {
    if (!o.halted) {
      const reason = prompt('EMERGENCY STOP — every running agent is aborted and no new work starts until you resume.\n\nReason:');
      if (reason === null) return;
      setBusy(true);
      await api('/emergency-stop', { method: 'POST', body: { reason: reason || 'CEO emergency stop' } }).finally(() => setBusy(false));
    } else {
      setBusy(true);
      await api('/resume', { method: 'POST', body: {} }).finally(() => setBusy(false));
    }
    await useCompany.getState().refreshOverview();
  };

  return (
    <div className="glass pointer-events-auto absolute left-1/2 top-3 z-20 flex -translate-x-1/2 items-center rounded-2xl px-3 py-2 shadow-xl">
      <div className="mr-2 flex items-center gap-2 border-r border-slate-700 pr-4">
        <span className={`h-2.5 w-2.5 rounded-full ${connected ? 'bg-emerald-400 shadow-[0_0_8px_#34d399]' : 'bg-red-500'}`} title={connected ? 'Live' : 'Disconnected'} />
        <div>
          <div className="whitespace-nowrap text-sm font-bold leading-tight">{o.company} HQ</div>
          <div className="text-[10px] uppercase tracking-wider text-slate-400">{connected ? 'live' : 'reconnecting…'}</div>
        </div>
      </div>
      <Stat label="Employees" value={`${o.employees.working}/${o.employees.active}`} title="Working / active" tone="text-sky-300" />
      <Stat label="In progress" value={inProgress} />
      <Stat label="Queued" value={(t.ready ?? 0) + (t.pending ?? 0)} />
      <Stat label="For CEO" value={o.pendingApprovals + (t.review ?? 0)} tone={o.pendingApprovals + (t.review ?? 0) ? 'text-amber-300' : undefined} title="Pending approvals + work awaiting your review" />
      <Stat label="Blocked" value={(t.blocked ?? 0)} tone={t.blocked ? 'text-red-400' : undefined} />
      <Stat label="Done" value={t.done ?? 0} tone="text-emerald-300" />
      <Stat label="AI spend" value={`$${o.runs.aiSpendUsd.toFixed(2)}`} />
      <button
        disabled={busy}
        onClick={toggleHalt}
        className={`ml-3 rounded-xl px-3 py-2 text-xs font-bold uppercase tracking-wider ${o.halted ? 'bg-emerald-500 text-slate-950 hover:bg-emerald-400' : 'bg-red-600 text-white hover:bg-red-500'}`}
      >
        {o.halted ? 'Resume company' : 'Emergency stop'}
      </button>
      <button
        onClick={() => { clearToken(); location.reload(); }}
        className="ml-2 rounded-lg px-2 py-2 text-xs text-slate-400 hover:text-slate-100"
        title="Sign out"
      >
        ⎋
      </button>
    </div>
  );
}

export function HaltBanner() {
  const halted = useCompany((s) => s.overview?.halted);
  if (!halted) return null;
  return (
    <div className="pointer-events-none absolute left-1/2 top-24 z-20 -translate-x-1/2 rounded-xl border border-red-500 bg-red-950/90 px-4 py-2 text-sm font-semibold text-red-200 shadow-xl">
      ⛔ Emergency stop active: no agent is running and no new work starts until you resume.
    </div>
  );
}

export function Legend() {
  const states = useCompany((s) => s.states);
  const counts: Record<string, number> = {};
  for (const v of Object.values(states)) counts[v.state] = (counts[v.state] ?? 0) + 1;
  return (
    <div className="glass pointer-events-auto absolute bottom-3 left-3 z-10 rounded-xl px-3 py-2 text-[11px]">
      <div className="mb-1 font-semibold uppercase tracking-wider text-slate-400">States (live)</div>
      <div className="grid grid-cols-2 gap-x-4 gap-y-0.5">
        {Object.entries(STATE_META).filter(([k]) => k !== 'offline').map(([k, m]) => (
          <div key={k} className="flex items-center gap-1.5">
            <span className="h-2 w-2 rounded-full" style={{ background: m.color }} />
            <span className="text-slate-300">{m.label}</span>
            {counts[k] ? <span className="font-bold text-slate-100">{counts[k]}</span> : null}
          </div>
        ))}
      </div>
      <div className="mt-1.5 text-slate-500">Drag to rotate · right-drag to pan · scroll to zoom · click a person</div>
    </div>
  );
}
