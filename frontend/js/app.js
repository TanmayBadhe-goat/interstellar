/**
 * app.js — Main application controller for the Pulse VM monitoring dashboard.
 *
 * Responsibilities:
 *   - Renders the fleet list (VM rows) and the summary panel beside it
 *   - Renders the VM status table
 *   - Renders active alerts
 *   - Polls the backend every 5 seconds for live data
 *   - Handles VM tab switching and chart range selection
 *   - Manages the login modal
 */

import { fetchVMs, fetchMetrics, fetchAlerts, resolveAlert, login, clearToken } from "./api.js";
import { initCharts, updateCharts, animateChartUpdate } from "./charts.js";

// ─── State ────────────────────────────────────────────────────────────────────
let vms            = [];         // latest VM list from API
let selectedVmId   = null;       // VM currently shown in charts
let chartHours     = 1;          // 1 or 24
let pollTimer      = null;
let lastAlertIds   = new Set();
let activeAlertCount = 0;        // updated by refreshAlerts, read by renderFleetSummary

// ─── DOM refs ─────────────────────────────────────────────────────────────────
const vmList       = document.getElementById("vm-list");
const fleetNumber   = document.getElementById("fleet-number");
const fleetCaption  = document.getElementById("fleet-caption");
const fleetAvgCpu   = document.getElementById("fleet-avg-cpu");
const fleetAvgMem   = document.getElementById("fleet-avg-mem");
const fleetAlerts   = document.getElementById("fleet-alerts");
const vmTabs       = document.getElementById("vm-tabs");
const alertBanner  = document.getElementById("alert-banner");
const alertInner   = document.getElementById("alert-inner");
const alertsBody   = document.getElementById("alerts-body");
const tableBody    = document.getElementById("table-body");
const lastRefresh  = document.getElementById("last-refresh");
const clockEl      = document.getElementById("header-clock");
const loginModal   = document.getElementById("login-modal");
const loginForm    = document.getElementById("login-form");
const loginError   = document.getElementById("login-error");
const authBtn      = document.getElementById("auth-btn");
const dismissAlert = document.getElementById("dismiss-alert");

// ─── Utilities ────────────────────────────────────────────────────────────────

/** Format bytes to human-readable string */
function fmtBytes(bytes) {
  if (bytes < 1024)       return `${bytes} B`;
  if (bytes < 1024 ** 2) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 ** 3) return `${(bytes / 1024 ** 2).toFixed(1)} MB`;
  return `${(bytes / 1024 ** 3).toFixed(1)} GB`;
}

/** Format uptime seconds → "Xh Ym" */
function fmtUptime(seconds) {
  if (!seconds) return "—";
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  if (h === 0) return `${m}m`;
  return `${h}h ${m}m`;
}

/** Return the severity CSS class for a percentage value */
function barClass(pct) {
  if (pct >= 85) return "bar-red";
  if (pct >= 65) return "bar-yellow";
  return "bar-green";
}

function fillClass(pct) {
  if (pct >= 85) return "fill-danger";
  if (pct >= 65) return "fill-warn";
  return "fill-ok";
}

/** Format relative time */
function relTime(isoStr) {
  const diff = (Date.now() - new Date(isoStr)) / 1000;
  if (diff < 60)   return `${Math.round(diff)}s ago`;
  if (diff < 3600) return `${Math.round(diff / 60)}m ago`;
  return `${Math.round(diff / 3600)}h ago`;
}

// ─── Inline metric stat (numeral + hairline bar, replaces circular gauges) ────

function metricStat(pct, label) {
  return `
    <div class="vm-stat">
      <span class="vm-stat-label">${label}</span>
      <span class="vm-stat-value">${Math.round(pct)}%</span>
      <div class="vm-stat-bar"><div class="vm-stat-bar-fill ${fillClass(pct)}" style="width:${pct}%"></div></div>
    </div>`;
}

// ─── VM Card Rendering ────────────────────────────────────────────────────────

const VM_ICON_PATHS = {
  // Web server — rack server
  "vm-1": '<rect x="3" y="4" width="18" height="7" rx="1.5"/><rect x="3" y="13" width="18" height="7" rx="1.5"/><path d="M7 7.5h.01M7 16.5h.01"/>',
  // App server — chip
  "vm-2": '<rect x="6" y="6" width="12" height="12" rx="2"/><path d="M9 2v3M15 2v3M9 19v3M15 19v3M2 9h3M2 15h3M19 9h3M19 15h3"/>',
  // DB server — cylinder
  "vm-3": '<ellipse cx="12" cy="5" rx="8" ry="3"/><path d="M4 5v14c0 1.66 3.58 3 8 3s8-1.34 8-3V5"/><path d="M4 12c0 1.66 3.58 3 8 3s8-1.34 8-3"/>',
};
const VM_ICON_DEFAULT = '<rect x="2" y="4" width="20" height="13" rx="2"/><path d="M8 21h8M12 17v4"/>';

const ICON_CHECK = '<svg viewBox="0 0 24 24" width="30" height="30" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><path d="m8 12 3 3 5-6"/></svg>';
const ICON_USER  = '<svg class="icon-inline" viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="8" r="4"/><path d="M4 21c0-4 4-6 8-6s8 2 8 6"/></svg>';

function vmIcon(vmId, size = 20) {
  const path = VM_ICON_PATHS[vmId] || VM_ICON_DEFAULT;
  return `<svg class="icon-inline" viewBox="0 0 24 24" width="${size}" height="${size}" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${path}</svg>`;
}

function renderVMRow(vm) {
  const cpu    = vm.cpu    ?? 0;
  const mem    = vm.memory ?? 0;
  const disk   = vm.disk   ?? 0;
  const status = vm.status || "stopped";
  const isUp   = status === "running";

  return `
    <li class="vm-row" id="row-${vm.id}" data-vm="${vm.id}">
      <div class="vm-row-main">
        <div class="vm-row-icon">${vmIcon(vm.id, 18)}</div>
        <div class="vm-row-info">
          <div class="vm-row-name">${vm.name}</div>
          <div class="vm-row-meta">${vm.ip} · ${vm.os || "Linux"}</div>
        </div>
      </div>
      ${metricStat(cpu, "CPU")}
      ${metricStat(mem, "MEM")}
      ${metricStat(disk, "DISK")}
      <div class="vm-row-status">
        <span class="status-badge ${status}">
          <span class="dot"></span>${isUp ? "Running" : "Stopped"}
        </span>
      </div>
    </li>`;
}

function renderVMList(list) {
  if (!vmList) return;
  vmList.innerHTML = list.map(renderVMRow).join("");
}

/** Big-number summary panel beside the VM list — deliberately asymmetric.
 *  Reads module state directly so it can be re-run from either refreshVMs()
 *  or refreshAlerts() without the two having to coordinate a shared payload. */
function renderFleetSummary() {
  if (!fleetNumber || vms.length === 0) return;
  const running = vms.filter((vm) => vm.status === "running").length;
  const avgCpu  = vms.reduce((s, vm) => s + (vm.cpu ?? 0), 0) / vms.length;
  const avgMem  = vms.reduce((s, vm) => s + (vm.memory ?? 0), 0) / vms.length;

  fleetNumber.textContent  = String(vms.length);
  fleetCaption.textContent = `${running} of ${vms.length} running`;
  fleetAvgCpu.textContent  = `${avgCpu.toFixed(0)}%`;
  fleetAvgMem.textContent  = `${avgMem.toFixed(0)}%`;
  fleetAlerts.textContent  = String(activeAlertCount);
  fleetNumber.classList.toggle("has-alerts", activeAlertCount > 0);
}

// ─── VM Tabs ──────────────────────────────────────────────────────────────────

function renderVMTabs(vmList) {
  if (!vmTabs) return;
  vmTabs.innerHTML = vmList.map((vm, i) => `
    <button class="vm-tab ${i === 0 && !selectedVmId ? "active" : selectedVmId === vm.id ? "active" : ""}"
            data-vm-id="${vm.id}"
            id="tab-${vm.id}">
      ${vmIcon(vm.id, 14)} ${vm.name}
    </button>
  `).join("");

  // Tab click handlers
  vmTabs.querySelectorAll(".vm-tab").forEach((btn) => {
    btn.addEventListener("click", async () => {
      vmTabs.querySelectorAll(".vm-tab").forEach((b) => b.classList.remove("active"));
      btn.classList.add("active");
      selectedVmId = btn.dataset.vmId;
      await loadChartData(true);
    });
  });

  // Select first VM by default
  if (!selectedVmId && vmList.length > 0) {
    selectedVmId = vmList[0].id;
  }
}

// ─── Status Table ─────────────────────────────────────────────────────────────

function pctCell(pct) {
  const cls = barClass(pct);
  return `<div class="td-bar-wrap">
    <div class="mini-bar"><div class="mini-bar-fill ${cls}" style="width:${pct}%"></div></div>
    <span class="td-pct">${pct.toFixed(0)}%</span>
  </div>`;
}

function renderTable(vmList) {
  if (!tableBody) return;
  tableBody.innerHTML = vmList.map((vm) => {
    const cpu  = vm.cpu    ?? 0;
    const mem  = vm.memory ?? 0;
    const disk = vm.disk   ?? 0;
    return `<tr>
      <td class="td-name">${vmIcon(vm.id, 15)} ${vm.name}</td>
      <td><span class="status-badge ${vm.status}"><span class="dot"></span>${vm.status}</span></td>
      <td class="td-mono">${vm.ip}</td>
      <td class="td-mono">${vm.os || "Linux"}</td>
      <td>${pctCell(cpu)}</td>
      <td>${pctCell(mem)}</td>
      <td>${pctCell(disk)}</td>
      <td class="td-mono">${vm.network_in ? fmtBytes(vm.network_in) : "—"}</td>
      <td class="td-mono" style="color:var(--ink-muted)">${vm.last_seen ? relTime(vm.last_seen) : "—"}</td>
    </tr>`;
  }).join("");
}

// ─── Alerts ───────────────────────────────────────────────────────────────────

function badgeClass(metric) {
  return { cpu: "badge-cpu", memory: "badge-memory", disk: "badge-disk" }[metric] || "badge-cpu";
}

function renderAlerts(alerts) {
  // Header banner (top of page)
  const active = alerts.filter((a) => !a.resolved);
  activeAlertCount = active.length;
  renderFleetSummary();

  if (active.length > 0) {
    alertBanner.classList.add("visible");
    alertInner.querySelector(".alert-text").innerHTML =
      `<strong>${active.length} active alert${active.length > 1 ? "s" : ""}:</strong> ` +
      active.slice(0, 3).map((a) => a.message).join(" &nbsp;|&nbsp; ");
  } else {
    alertBanner.classList.remove("visible");
  }

  // Alerts table
  if (!alertsBody) return;
  if (alerts.length === 0) {
    alertsBody.innerHTML = `
      <div class="empty-state">
        <div class="empty-state-icon">${ICON_CHECK}</div>
        No active alerts — all systems healthy
      </div>`;
    return;
  }

  alertsBody.innerHTML = alerts.map((a) => `
    <div class="alert-row" id="alert-${a.id}">
      <span class="alert-metric-badge ${badgeClass(a.metric)}">${a.metric.toUpperCase()}</span>
      <span class="alert-msg">${a.message}</span>
      <span class="alert-value">${a.value.toFixed(1)}%</span>
      <span class="alert-time">${relTime(a.fired_at)}</span>
      <button class="resolve-btn" onclick="window._resolveAlert(${a.id})">Resolve</button>
    </div>
  `).join("");
}

window._resolveAlert = async (id) => {
  try {
    await resolveAlert(id);
    document.getElementById(`alert-${id}`)?.remove();
    await refreshAlerts();
  } catch (e) {
    console.error("Resolve failed:", e);
  }
};

// ─── Data Loading ─────────────────────────────────────────────────────────────

async function refreshVMs() {
  try {
    vms = await fetchVMs();
    renderVMList(vms);
    renderVMTabs(vms);
    renderTable(vms);
    renderFleetSummary();
    if (lastRefresh) lastRefresh.textContent = `Updated ${new Date().toLocaleTimeString()}`;
  } catch (err) {
    console.error("Failed to fetch VMs:", err);
    if (lastRefresh) lastRefresh.textContent = "Connection lost — retrying…";
  }
}

async function refreshAlerts() {
  try {
    const alerts = await fetchAlerts();
    renderAlerts(alerts);
  } catch (err) {
    console.error("Failed to fetch alerts:", err);
  }
}

async function loadChartData(animate = false) {
  if (!selectedVmId) return;
  try {
    const records = await fetchMetrics(selectedVmId, chartHours, chartHours === 1 ? 120 : 288);
    if (animate) {
      animateChartUpdate(records);
    } else {
      updateCharts(records);
    }
  } catch (err) {
    console.error("Failed to fetch metrics:", err);
  }
}

async function pollAll() {
  // refreshVMs() must resolve first — it sets selectedVmId (via renderVMTabs),
  // which loadChartData() depends on. Running them in parallel would leave
  // selectedVmId null on the first call and silently skip the chart fetch.
  await refreshVMs();
  await Promise.all([refreshAlerts(), loadChartData()]);
}

// ─── Clock ────────────────────────────────────────────────────────────────────

function updateClock() {
  if (!clockEl) return;
  clockEl.textContent = new Date().toLocaleTimeString();
}

// ─── Range Tabs ───────────────────────────────────────────────────────────────

document.querySelectorAll(".range-tab").forEach((btn) => {
  btn.addEventListener("click", async () => {
    document.querySelectorAll(".range-tab").forEach((b) => b.classList.remove("active"));
    btn.classList.add("active");
    chartHours = parseInt(btn.dataset.hours, 10);
    await loadChartData(true);
  });
});

// ─── Login Modal ────────────────────────────────────────────────────────────
// aria-modal="true" on the dialog only announces modality — it does not trap
// keyboard focus. Without the trap below, Tab from the open dialog falls
// through to the dashboard content sitting underneath the overlay.

function openLoginModal() {
  loginModal.classList.remove("hidden");
  document.getElementById("login-username")?.focus();
  document.addEventListener("keydown", trapModalFocus);
}

function closeLoginModal() {
  loginModal.classList.add("hidden");
  document.removeEventListener("keydown", trapModalFocus);
  authBtn.focus();
}

function trapModalFocus(e) {
  if (e.key === "Escape") {
    closeLoginModal();
    return;
  }
  if (e.key !== "Tab") return;

  const focusable = loginModal.querySelectorAll("input, button");
  const first = focusable[0];
  const last  = focusable[focusable.length - 1];

  if (e.shiftKey && document.activeElement === first) {
    e.preventDefault();
    last.focus();
  } else if (!e.shiftKey && document.activeElement === last) {
    e.preventDefault();
    first.focus();
  }
}

authBtn?.addEventListener("click", () => {
  if (loginModal.classList.contains("hidden")) {
    openLoginModal();
  } else {
    closeLoginModal();
  }
});

dismissAlert?.addEventListener("click", () => {
  alertBanner.classList.remove("visible");
});

loginForm?.addEventListener("submit", async (e) => {
  e.preventDefault();
  loginError.style.display = "none";
  const username = document.getElementById("login-username").value;
  const password = document.getElementById("login-password").value;
  try {
    await login(username, password);
    closeLoginModal();
    authBtn.innerHTML = ICON_USER;
    authBtn.append(document.createTextNode(" " + username));
    await pollAll();
  } catch (err) {
    loginError.textContent = err.message;
    loginError.style.display = "block";
  }
});

// Close modal on overlay click
loginModal?.addEventListener("click", (e) => {
  if (e.target === loginModal) closeLoginModal();
});

// ─── Init ─────────────────────────────────────────────────────────────────────

async function init() {
  // Init charts
  initCharts();

  // Clock
  updateClock();
  setInterval(updateClock, 1000);

  // Initial data load
  await pollAll();

  // Start live polling every 5 seconds
  pollTimer = setInterval(pollAll, 5000);
}

document.addEventListener("DOMContentLoaded", init);
