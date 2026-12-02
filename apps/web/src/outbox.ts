/**
 * Offline outbox: answers that couldn't be sent are kept on the device and replayed when the
 * network returns. Each carries a clientId, so the server stores it exactly once (idempotent).
 */
const KEY = "exetat.outbox.v1";
type Entry = { path: string; body: unknown; queuedAt: number };

const load = (): Entry[] => { try { return JSON.parse(localStorage.getItem(KEY) ?? "[]"); } catch { return []; } };
const save = (xs: Entry[]) => { try { localStorage.setItem(KEY, JSON.stringify(xs.slice(-500))); } catch { /* storage full/disabled */ } };

export function enqueue(path: string, body: unknown) { save([...load(), { path, body, queuedAt: Date.now() }]); }

let flushing = false;
export async function flush() {
  if (flushing || !navigator.onLine) return;
  flushing = true;
  try {
    const remaining: Entry[] = [];
    for (const e of load()) {
      try {
        const r = await fetch(`/api${e.path}`, { method: "POST", credentials: "same-origin", headers: { "content-type": "application/json" }, body: JSON.stringify(e.body) });
        // Keep only on network/server errors; 4xx means the server has decided (e.g. attempt closed).
        if (r.status >= 500) remaining.push(e);
      } catch { remaining.push(e); }
    }
    save(remaining);
  } finally { flushing = false; }
}

export function startOutbox() {
  window.addEventListener("online", () => void flush());
  void flush();
}
