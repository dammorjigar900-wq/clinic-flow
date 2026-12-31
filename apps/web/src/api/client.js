import { useAuthStore } from '../store/authStore';

const BASE = (import.meta.env.VITE_API_URL || '').replace(/\/$/, '');

export class ApiError extends Error {
  constructor(status, code, message, fields) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.fields = fields || null; // same { "field.path": "message" } shape the shared schemas produce
  }
}

export async function request(path, { method = 'GET', body, signal, headers } = {}) {
  const { token } = useAuthStore.getState();
  let res;
  try {
    res = await fetch(`${BASE}/api/v1${path}`, {
      method, signal,
      headers: { ...headers, ...(body ? { 'Content-Type': 'application/json' } : {}), ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
  } catch (e) {
    if (e.name === 'AbortError') throw e;
    throw new ApiError(0, 'NETWORK', 'Cannot reach the server. Check your connection and try again.');
  }
  const json = await res.json().catch(() => null);
  if (!res.ok) {
    const err = (json && json.error) || {};
    if (res.status === 401 && token) useAuthStore.getState().logout(); // expired / revoked session
    throw new ApiError(res.status, err.code || 'ERROR', err.message || `Request failed (${res.status})`, err.fields);
  }
  return json;
}
