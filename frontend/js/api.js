/**
 * api.js — All backend HTTP calls for the VM Monitoring Dashboard.
 *
 * Abstracts the fetch() calls so app.js and charts.js stay clean.
 * Uses the API_KEY ("demo-api-key-change-in-prod") for quick demo access;
 * the full JWT flow is also supported via the login() function.
 *
 * Course Outcome 5 — Security: all requests carry an Authorization header.
 */

// Relative by default — nginx proxies /api/* to the backend (see nginx.conf),
// so the browser never needs to know the backend's host or port. Override
// with window.API_BASE (set before this module loads) for standalone use
// against a backend running outside the nginx proxy.
const API_BASE = window.API_BASE || "/api";

let _token = localStorage.getItem("vm_dash_token") || "demo-api-key-change-in-prod";

/** Update the auth token (called after login) */
export function setToken(t) {
  _token = t;
  localStorage.setItem("vm_dash_token", t);
}

/** Clear token (logout) */
export function clearToken() {
  _token = "demo-api-key-change-in-prod";
  localStorage.removeItem("vm_dash_token");
}

/** Base fetch wrapper with auth header and error handling */
async function apiFetch(path, opts = {}) {
  const res = await fetch(`${API_BASE}${path}`, {
    ...opts,
    headers: {
      "Authorization": `Bearer ${_token}`,
      "Content-Type": "application/json",
      ...(opts.headers || {}),
    },
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({ detail: res.statusText }));
    throw new Error(err.detail || `HTTP ${res.status}`);
  }
  return res.json();
}

/** POST /auth/token — exchange credentials for JWT */
export async function login(username, password) {
  const body = new URLSearchParams({ username, password });
  const res = await fetch(`${API_BASE}/auth/token`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body,
  });
  if (!res.ok) throw new Error("Invalid credentials");
  const data = await res.json();
  setToken(data.access_token);
  return data;
}

/** GET /vms — list all VMs with current stats */
export async function fetchVMs() {
  return apiFetch("/vms");
}

/**
 * GET /vms/{id}/metrics?hours=N&limit=L
 * Returns time-series array for the given VM.
 */
export async function fetchMetrics(vmId, hours = 1, limit = 120) {
  return apiFetch(`/vms/${vmId}/metrics?hours=${hours}&limit=${limit}`);
}

/** GET /alerts — active alerts */
export async function fetchAlerts() {
  return apiFetch("/alerts");
}

/** POST /alerts/{id}/resolve */
export async function resolveAlert(alertId) {
  return apiFetch(`/alerts/${alertId}/resolve`, { method: "POST" });
}
