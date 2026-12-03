import { getToken } from './api';
import { useCompany } from './store';

/** Connects to the backend event stream. Everything the office shows comes through here. */
export function connectLive(): () => void {
  let ws: WebSocket | null = null;
  let stopped = false;
  let retry = 500;

  const open = () => {
    const proto = location.protocol === 'https:' ? 'wss' : 'ws';
    ws = new WebSocket(`${proto}://${location.host}/api/live?token=${encodeURIComponent(getToken())}`);
    ws.onopen = () => {
      retry = 500;
      useCompany.getState().setConnected(true);
    };
    ws.onmessage = (m) => {
      const msg = JSON.parse(m.data);
      if (msg.type === 'hello') useCompany.getState().hello(msg.overview, msg.states);
      else if (msg.type === 'event') useCompany.getState().ingest(msg.event);
    };
    ws.onclose = () => {
      useCompany.getState().setConnected(false);
      if (!stopped) setTimeout(open, (retry = Math.min(retry * 2, 10_000)));
    };
  };
  open();
  return () => {
    stopped = true;
    ws?.close();
  };
}
