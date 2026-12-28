// Share simultaneous exact-endpoint reads only. Authentication transitions
// invalidate and abort pending snapshots before and after login/logout.
type Snapshot = { status: number; ok: boolean; payload: unknown };
type Pending = { controller: AbortController; promise: Promise<Snapshot> };
const pending = new Map<string, Pending>();
export function clearDashboardRequests() {
  for (const item of pending.values()) item.controller.abort();
  pending.clear();
}
export async function fetchDashboardAuth(input: RequestInfo | URL, init?: RequestInit) {
  clearDashboardRequests();
  try { return await fetch(input, init); }
  finally { clearDashboardRequests(); }
}
export async function fetchDashboardJson<T>(endpoint: string): Promise<{ status: number; ok: boolean; payload: T }> {
  const current = pending.get(endpoint);
  if (current) return current.promise as Promise<{ status: number; ok: boolean; payload: T }>;
  const controller = new AbortController();
  const promise = fetch(endpoint, { cache: "no-store", signal: controller.signal }).then(async (response) => {
    const payload: unknown = await response.json();
    controller.signal.throwIfAborted();
    return { status: response.status, ok: response.ok, payload };
  });
  const request = { controller, promise };
  pending.set(endpoint, request);
  try { return await promise as { status: number; ok: boolean; payload: T }; }
  finally { if (pending.get(endpoint) === request) pending.delete(endpoint); }
}
