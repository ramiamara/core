import { useEffect, useMemo, useRef, useState } from 'react';
import { api, type Channel, type CompanyEvent, type Message } from '../api';
import { useCompany } from '../store';

const EVENT_ICON: Record<string, string> = {
  'task.created': '📝', 'task.in_progress': '▶️', 'task.done': '✅', 'task.review': '📨', 'task.failed': '❌', 'task.blocked': '⛔',
  'task.waiting_children': '🔀', 'task.waiting_approval': '⏳', 'task.ready': '🔁', 'task.progress': '📈', 'task.cancelled': '🚫',
  'approval.requested': '🛎️', 'approval.approved': '👍', 'approval.rejected': '👎', 'approval.reviewed': '🛡️',
  'run.started': '🚀', 'run.succeeded': '🏁', 'run.failed': '⚠️', 'run.aborted': '⏹️', 'security.denied': '🛡️',
  'employee.hired': '🎉', 'department.created': '🏢', 'project.created': '📁', 'company.halted': '🛑', 'company.resumed': '🟢', 'company.recovered': '♻️',
};

export function timeAgo(ts: string) {
  const s = Math.max(0, (Date.now() - new Date(ts).getTime()) / 1000);
  if (s < 60) return `${Math.floor(s)}s`;
  if (s < 3600) return `${Math.floor(s / 60)}m`;
  if (s < 86400) return `${Math.floor(s / 3600)}h`;
  return `${Math.floor(s / 86400)}d`;
}

export function SidePanel() {
  const panel = useCompany((s) => s.panel);
  const setPanel = useCompany((s) => s.setPanel);
  return (
    <div className="glass pointer-events-auto absolute bottom-3 right-3 top-3 z-10 flex w-[360px] flex-col rounded-2xl shadow-xl">
      <div className="flex border-b border-slate-700/60 p-1.5">
        {(['feed', 'channels'] as const).map((p) => (
          <button key={p} onClick={() => setPanel(p)} className={`flex-1 rounded-lg py-1.5 text-xs font-semibold uppercase tracking-wider ${panel === p ? 'bg-slate-700/70 text-white' : 'text-slate-400 hover:text-slate-200'}`}>
            {p === 'feed' ? 'Activity' : 'Channels'}
          </button>
        ))}
      </div>
      {panel === 'feed' ? <Feed /> : <Channels />}
    </div>
  );
}

function Feed() {
  const feed = useCompany((s) => s.feed);
  const select = useCompany((s) => s.select);
  const [, tick] = useState(0);
  useEffect(() => {
    const t = setInterval(() => tick((n) => n + 1), 15000);
    return () => clearInterval(t);
  }, []);
  if (!feed.length) return <div className="p-6 text-center text-sm text-slate-500">No activity yet. Assign a task to an employee to get started.</div>;
  return (
    <div className="scroll-thin flex-1 overflow-y-auto p-2">
      {feed.map((e: CompanyEvent) => (
        <button
          key={e.id}
          onClick={() => e.employeeId && select(e.employeeId)}
          className="flex w-full items-start gap-2 rounded-lg px-2 py-1.5 text-left hover:bg-slate-800/60"
        >
          <span className="mt-0.5 w-5 shrink-0 text-center text-sm">{EVENT_ICON[e.type] ?? '•'}</span>
          <span className="line-clamp-3 flex-1 text-[12.5px] leading-snug text-slate-200" title={e.summary}>{e.summary}</span>
          <span className="shrink-0 text-[10px] text-slate-500">{timeAgo(e.ts)}</span>
        </button>
      ))}
    </div>
  );
}

function Channels() {
  const [channels, setChannels] = useState<Channel[]>([]);
  const [active, setActive] = useState('company');
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<Message[] | null>(null);
  useEffect(() => {
    void api<Channel[]>('/channels').then((c) => setChannels(c.filter((x) => x.kind !== 'dm')));
  }, []);

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <form
        className="px-2 pt-2"
        onSubmit={async (e) => {
          e.preventDefault();
          setResults(query.trim() ? await api<Message[]>(`/search?q=${encodeURIComponent(query)}`) : null);
        }}
      >
        <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search all conversations…" className="w-full rounded-lg border border-slate-700 bg-slate-900/80 px-3 py-1.5 text-sm outline-none focus:border-sky-400" />
      </form>
      {results ? (
        <div className="scroll-thin flex-1 overflow-y-auto p-2">
          <button onClick={() => { setResults(null); setQuery(''); }} className="mb-2 text-xs text-sky-400">← back to channels</button>
          {results.length === 0 && <div className="text-sm text-slate-500">No messages found.</div>}
          {results.map((m) => (
            <div key={m.id} className="mb-2 rounded-lg bg-slate-800/50 p-2 text-[12.5px]">
              <div className="mb-0.5 text-[10px] text-slate-400">{m.channelId} · {m.sender} · {timeAgo(m.ts)}</div>
              <div className="whitespace-pre-wrap text-slate-200">{m.text.slice(0, 400)}</div>
            </div>
          ))}
        </div>
      ) : (
        <>
          <div className="scroll-thin flex gap-1 overflow-x-auto px-2 py-2">
            {channels.map((c) => (
              <button key={c.id} onClick={() => setActive(c.id)} className={`shrink-0 rounded-full px-2.5 py-1 text-[11px] font-semibold ${active === c.id ? 'bg-sky-500 text-slate-950' : 'bg-slate-800 text-slate-300 hover:bg-slate-700'}`}>
                {c.kind === 'company' ? '# company' : `# ${c.name}`}
              </button>
            ))}
          </div>
          <Conversation channelId={active} placeholder={active === 'company' ? 'Message the whole company (the General Manager answers)…' : 'Message this department (its manager answers)…'} />
        </>
      )}
    </div>
  );
}

/** A channel's history plus live messages; posting runs the real responding agent. */
export function Conversation({ channelId, placeholder, endpoint }: { channelId: string; placeholder: string; endpoint?: string }) {
  const [history, setHistory] = useState<Message[]>([]);
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const live = useCompany((s) => s.messages);
  const employees = useCompany((s) => s.employees);
  const bottom = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setHistory([]);
    void api<Message[]>(`/channels/${encodeURIComponent(channelId)}/messages?limit=100`).then(setHistory);
  }, [channelId]);

  const messages = useMemo(() => {
    const map = new Map<number, Message>();
    for (const m of history) map.set(m.id, m);
    for (const m of live) if (m.channelId === channelId) map.set(m.id, m);
    return [...map.values()].sort((a, b) => a.id - b.id);
  }, [history, live, channelId]);

  useEffect(() => bottom.current?.scrollIntoView({ behavior: 'smooth' }), [messages.length, sending]);

  const nameOf = (id: string) => (id === 'ceo' ? 'You (CEO)' : employees.find((e) => e.id === id)?.name ?? id);

  const send = async () => {
    const t = text.trim();
    if (!t || sending) return;
    setSending(true);
    setError(null);
    setText('');
    try {
      await api(endpoint ?? `/channels/${encodeURIComponent(channelId)}/post`, { method: 'POST', body: { text: t } });
    } catch (e) {
      setError((e as Error).message);
      setText(t);
    } finally {
      setSending(false);
    }
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="scroll-thin flex-1 space-y-2 overflow-y-auto px-3 py-2">
        {messages.length === 0 && <div className="py-6 text-center text-sm text-slate-500">No messages yet.</div>}
        {messages.map((m) => (
          <div key={m.id} className={`flex ${m.sender === 'ceo' ? 'justify-end' : 'justify-start'}`}>
            <div className={`max-w-[88%] rounded-2xl px-3 py-2 text-[13px] leading-relaxed ${m.sender === 'ceo' ? 'bg-sky-600 text-white' : 'bg-slate-800 text-slate-100'}`}>
              {m.sender !== 'ceo' && <div className="mb-0.5 text-[10px] font-semibold text-sky-300">{nameOf(m.sender)}</div>}
              <div className="whitespace-pre-wrap break-words">{m.text}</div>
              <div className="mt-0.5 text-right text-[9px] opacity-60">{new Date(m.ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</div>
            </div>
          </div>
        ))}
        {sending && <div className="text-xs italic text-slate-400">Agent is working on a reply (real Claude run)…</div>}
        <div ref={bottom} />
      </div>
      {error && <div className="px-3 pb-1 text-xs text-red-400">{error}</div>}
      <form className="flex gap-2 border-t border-slate-700/60 p-2" onSubmit={(e) => { e.preventDefault(); void send(); }}>
        <textarea
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); void send(); } }}
          rows={2}
          placeholder={placeholder}
          className="flex-1 resize-none rounded-lg border border-slate-700 bg-slate-900/80 px-2.5 py-1.5 text-[13px] outline-none focus:border-sky-400"
        />
        <VoiceButton onText={(t) => setText((cur) => (cur ? cur + ' ' : '') + t)} />
        <button disabled={sending || !text.trim()} className="rounded-lg bg-sky-500 px-3 text-sm font-semibold text-slate-950 disabled:opacity-40">Send</button>
      </form>
    </div>
  );
}

/** Browser speech-to-text (Web Speech API) where supported; the text goes to the real agent like typed text. */
function VoiceButton({ onText }: { onText: (t: string) => void }) {
  const SR = (window as any).SpeechRecognition ?? (window as any).webkitSpeechRecognition;
  const [on, setOn] = useState(false);
  if (!SR) return null;
  return (
    <button
      type="button"
      title="Dictate (browser speech recognition)"
      onClick={() => {
        const r = new SR();
        r.lang = navigator.language || 'en-US';
        r.interimResults = false;
        r.onresult = (e: any) => onText(e.results[0][0].transcript);
        r.onend = () => setOn(false);
        setOn(true);
        r.start();
      }}
      className={`rounded-lg px-2 text-lg ${on ? 'bg-red-600' : 'bg-slate-800 hover:bg-slate-700'}`}
    >
      🎙️
    </button>
  );
}
