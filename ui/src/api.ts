import type { Place, Trip, Road } from './model.ts';

import { demoRoads } from './demo.ts';

async function json<T>(url: string, signal: AbortSignal, data?: unknown): Promise<T> {
  const res = await fetch(url, {
    signal: AbortSignal.any([signal, AbortSignal.timeout(90000)]),
    ...(data ? {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json'
      },
      body: JSON.stringify(data)
    } : {})
  });
  if (!res.headers.get('content-type')?.includes('application/json')) throw Error('The route service is unavailable.');
  const value = await res.json();
  if (!res.ok) throw Error(value.error || value.detail || Object.values(value).flat().join(' '));
  return value;
}

export const search = (term: string, signal: AbortSignal) => json<Place[]>('/api/places/?q=' + encodeURIComponent(term), signal);

export async function plan(t: Trip, signal: AbortSignal) {
  if (t.demo) return demoRoads(t);
  return json<Road[]>('/api/plan/', signal, {
    ...t,
    origin: t.origin.p,
    destination: t.destination.p
  });
}
