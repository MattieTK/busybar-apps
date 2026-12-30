// Remote HTTP(S) helpers for the device runtime.
// The firmware has no working AbortController, so timeouts are a race with a timer.
// Keep responses small: the body is parsed into the app's JS heap (128 KiB by default).

export class HttpError extends Error {
  readonly status: number;
  constructor(status: number, message: string) { super(message); this.status = status; }
}

export function withTimeout<T>(p: Promise<T>, ms: number, what: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const t = setTimeout(() => reject(new Error(`${what}: timed out after ${ms} ms`)), ms);
    p.then((v) => { clearTimeout(t); resolve(v); }, (e) => { clearTimeout(t); reject(e); });
  });
}

/** GET a JSON document. Throws HttpError on non-2xx. */
export async function getJson<T>(url: string, headers?: Record<string, string>, timeoutMs = 10000): Promise<T> {
  const res = await withTimeout(fetch(url, headers ? { headers } : undefined), timeoutMs, url);
  if (!res.ok) throw new HttpError(res.status, `HTTP ${res.status} for ${url}`);
  return (await res.json()) as T;
}

/** Query string from a plain object (URLSearchParams does not exist on the device). */
export function qs(params: Record<string, string | number | boolean | undefined>): string {
  const parts: string[] = [];
  for (const k in params) {
    const v = params[k];
    if (v === undefined) continue;
    parts.push(`${encodeURIComponent(k)}=${encodeURIComponent(String(v))}`);
  }
  return parts.length ? `?${parts.join("&")}` : "";
}

/**
 * Polls `task` every `everyMs`, backing off (x2, up to maxMs) while it fails.
 * Returns a stop function. The first run happens immediately.
 */
export function poll(task: () => Promise<void>, everyMs: number, onError: (err: unknown) => void, maxMs = 10 * 60 * 1000): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let stopped = false;
  let delay = everyMs;
  const run = () => {
    timer = undefined;
    task().then(
      () => { delay = everyMs; },
      (err) => { if (stopped) return; onError(err); delay = Math.min(maxMs, delay === everyMs ? Math.max(5000, everyMs / 4) : delay * 2); },
    ).then(() => { if (!stopped) timer = setTimeout(run, delay); });
  };
  run();
  return () => { stopped = true; if (timer !== undefined) clearTimeout(timer); };
}
