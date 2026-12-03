import { StrictMode, useCallback, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import './index.css';
import { ApiError, clearToken, getToken } from './api';
import { connectLive } from './live';
import { Office } from './office/Office';
import { useCompany } from './store';
import { ProfileDrawer } from './ui/ProfileDrawer';
import { SidePanel } from './ui/SidePanel';
import { HaltBanner, Legend, Login, RoomTabs, TopBar } from './ui/TopBar';

function App() {
  const [authed, setAuthed] = useState(!!getToken());
  const [ready, setReady] = useState(false);
  const [error, setError] = useState<string | undefined>();

  const start = useCallback(async () => {
    try {
      await useCompany.getState().load();
      setReady(true);
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) {
        clearToken();
        setAuthed(false);
        setError('That token was not accepted.');
      } else setError(`Cannot reach the company server: ${(e as Error).message}`);
    }
  }, []);

  useEffect(() => {
    if (!authed) return;
    void start();
    return connectLive();
  }, [authed, start]);

  if (!authed) return <Login error={error} onDone={() => { setError(undefined); setAuthed(true); }} />;
  if (!ready) return <div className="flex h-full items-center justify-center text-slate-400">{error ?? 'Opening headquarters…'}</div>;
  return (
    <div className="relative h-full w-full">
      <Office />
      <div className="pointer-events-none absolute inset-0">
        <RoomTabs />
        <TopBar />
        <HaltBanner />
        <Legend />
        <SidePanel />
        <ProfileDrawer />
      </div>
    </div>
  );
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
