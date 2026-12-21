export class ApiError extends Error {
  constructor(status, code, message) { super(message); this.status = status; this.code = code; }
}

async function request(method, path, body) {
  const res = await fetch(`/api${path}`, {
    method,
    credentials: 'same-origin',
    // Writes are always JSON (the server rejects anything else as a CSRF guard).
    headers: method === 'GET' ? {} : { 'content-type': 'application/json' },
    body: method === 'GET' ? undefined : JSON.stringify(body ?? {}),
  });
  if (res.status === 204) return null;
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(res.status, data.error?.code, data.error?.message ?? 'Request failed');
  return data;
}

export const api = {
  tank: () => request('GET', '/tank'),
  list: ({ sort, cursor }) =>
    request('GET', `/fish?sort=${sort}&limit=24${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`),
  mine: () => request('GET', '/fish/mine'),
  get: (id) => request('GET', `/fish/${id}`),
  create: (fish) => request('POST', '/fish', fish),
  like: (id) => request('POST', `/fish/${id}/like`),
  report: (id, reason) => request('POST', `/fish/${id}/report`, { reason }),
  remove: (id) => request('DELETE', `/fish/${id}`),
};
