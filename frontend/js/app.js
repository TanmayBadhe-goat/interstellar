/**
 * app.js — Main application controller for the VM Monitoring Dashboard.
 *
 * Responsibilities:
 *   - Renders VM cards with animated SVG circular gauges
 *   - Renders the VM status table
 *   - Renders active alerts
 *   - Polls the backend every 5 seconds for live data
 *   - Handles VM tab switching and chart range selection
 *   - Manages the login modal
 *
 * Course Outcome 4 — Frontend Visualisation:
 *   Demonstrates a real-time, interactive dashboard that aggregates and
 *   displays cloud infrastructure metrics for multiple VMs simultaneously.
 */

import { fetchVMs, fetchMetrics, fetchAlerts, resolveAlert, login, clearToken } from "./api.js";
import { initCharts, updateCharts, animateChartUpdate } from "./charts.js";

// ─── State ────────────────────────────────────────────────────────────────────
let vms            = [];         // latest VM list from API
let selectedVmId   = null;       // VM currently shown in charts
let chartHours     = 1;          // 1 or 24
let pollTimer      = null;
let lastAlertIds   = new Set();

// ─── DOM refs ─────────────────────────────────────────────────────────────────
const vmGrid       = document.getElementById("vm-grid");
const vmTabs       = document.getElementById("vm-tabs");
const alertBanner  = document.getElementById("alert-banner");
const alertInner   = document.getElementById("alert-inner");
const alertsBody   = document.getElementById("alerts-body");
const tableBody    = document.getElementById("table-body");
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

/** Return CSS class + color for a percentage value */
function barClass(pct) {
  if (pct >= 85) return "bar-red";
  if (pct >= 65) return "bar-yellow";
  return "bar-green";
}

function gaugeColor(pct) {
  if (pct >= 85) return "#ff4757";
  if (pct >= 65) return "#ffd60a";
  return "#00e5a0";
}

/** Format relative time */
function relTime(isoStr) {
  const diff = (Date.now() - new Date(isoStr)) / 1000;
  if (diff < 60)   return `${Math.round(diff)}s ago`;
  if (diff < 3600) return `${Math.round(diff / 60)}m ago`;
  return `${Math.round(diff / 3600)}h ago`;
}

// ─── SVG Circular Gauge ───────────────────────────────────────────────────────

/**
 * Generate SVG markup for an animated circular gauge.
 * @param {number} pct    — 0–100
 * @param {string} label  — "CPU" | "MEM" | "DISK"
 * @param {string} unit   — "%" or suffix
 */
function buildGaugeSVG(pct, label, unit = "%") {
  const size  = 76;
  const r     = 28;
  const circ  = 2 * Math.PI * r;
  const fill  = circ - (pct / 100) * circ;
  const color = gaugeColor(pct);

  return `
    <div class="gauge-wrap tooltip-wrap">
      <div class="tooltip">${label}: ${pct.toFixed(1)}${unit}</div>
      <svg class="gauge-svg" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}">
        <circle class="gauge-bg"   cx="${size/2}" cy="${size/2}" r="${r}" stroke-width="6"/>
        <circle class="gauge-fill" cx="${size/2}" cy="${size/2}" r="${r}"
          stroke="${color}"
          stroke-width="6"
          stroke-dasharray="${circ}"
          stroke-dashoffset="${fill}"
        />
        <text
          x="${size/2}" y="${size/2}"
          text-anchor="middle" dominant-baseline="central"
          transform="rotate(90,${size/2},${size/2})"
          fill="${color}"
          font-family="'JetBrains Mono',monospace"
          font-size="11"
          font-weight="700"
        >${Math.round(pct)}</text>
      </svg>
      <span class="gauge-label">${label}</span>
    </div>`;
}

// ─── VM Card Rendering ────────────────────────────────────────────────────────

function vmIcon(vmId) {
  const icons = { "vm-1": "🖥️", "vm-2": "⚙️", "vm-3": "🗄️" };
  return icons[vmId] || "💻";
}

function renderVMCard(vm) {
  const cpu    = vm.cpu    ?? 0;
  const mem    = vm.memory ?? 0;
  const disk   = vm.disk   ?? 0;
  const netIn  = vm.network_in  ? fmtBytes(vm.network_in)  : "—";
  const netOut = vm.network_out ? fmtBytes(vm.network_out) : "—";
  const status = vm.status || "stopped";
  const isUp   = status === "running";

  return `
    <div class="vm-card" id="card-${vm.id}" data-vm="${vm.id}">
      <div class="vm-card-header">
        <div class="vm-icon">${vmIcon(vm.id)}</div>
        <div class="vm-info">
          <div class="vm-name">${vm.name}</div>
          <div class="vm-ip mono">${vm.ip}</div>
          <div class="vm-os">${vm.os || "Linux"}</div>
        </div>
        <span class="status-badge ${status}">
          <span class="dot"></span>${isUp ? "Running" : "Stopped"}
        </span>
      </div>

      <div class="gauges-row">
        ${buildGaugeSVG(cpu,  "CPU",  "%")}
        ${buildGaugeSVG(mem,  "MEM",  "%")}
        ${buildGaugeSVG(disk, "DISK", "%")}
      </div>

      <div class="network-row">
        <div class="net-stat">
          <span class="net-stat-label">↓ NET IN</span>
          <span class="net-stat-value">${netIn}</span>
        </div>
        <div class="net-stat">
          <span class="net-stat-label">LAST SEEN</span>
          <span class="net-stat-value" style="color:var(--text-muted);font-size:0.72rem">
            ${vm.last_seen ? relTime(vm.last_seen) : "—"}
          </span>
        </div>
        <div class="net-stat">
          <span class="net-stat-label">↑ NET OUT</span>
          <span class="net-stat-value">${netOut}</span>
        </div>
      </div>
    </div>`;
}

function renderVMGrid(vmList) {
  if (!vmGrid) return;
  vmGrid.innerHTML = vmList.map(renderVMCard).join("");
}

// ─── VM Tabs ──────────────────────────────────────────────────────────────────

function renderVMTabs(vmList) {
  if (!vmTabs) return;
  vmTabs.innerHTML = vmList.map((vm, i) => `
    <button class="vm-tab ${i === 0 && !selectedVmId ? "active" : selectedVmId === vm.id ? "active" : ""}"
            data-vm-id="${vm.id}"
            id="tab-${vm.id}">
      ${vmIcon(vm.id)} ${vm.name}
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
      <td class="td-name">${vmIcon(vm.id)} ${vm.name}</td>
      <td><span class="status-badge ${vm.status}"><span class="dot"></span>${vm.status}</span></td>
      <td class="td-mono">${vm.ip}</td>
      <td class="td-mono">${vm.os || "Linux"}</td>
      <td>${pctCell(cpu)}</td>
      <td>${pctCell(mem)}</td>
      <td>${pctCell(disk)}</td>
      <td class="td-mono" style="color:var(--neon-cyan)">${vm.network_in ? fmtBytes(vm.network_in) : "—"}</td>
      <td class="td-mono" style="color:var(--text-muted)">${vm.last_seen ? relTime(vm.last_seen) : "—"}</td>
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

  if (active.length > 0) {
    alertBanner.classList.add("visible");
    alertInner.querySelector(".alert-text").innerHTML =
      `<strong>⚠ ${active.length} active alert${active.length > 1 ? "s" : ""}:</strong> ` +
      active.slice(0, 3).map((a) => a.message).join(" &nbsp;|&nbsp; ");
  } else {
    alertBanner.classList.remove("visible");
  }

  // Alerts table
  if (!alertsBody) return;
  if (alerts.length === 0) {
    alertsBody.innerHTML = `
      <div class="empty-state">
        <div class="empty-state-icon">✅</div>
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
    renderVMGrid(vms);
    renderVMTabs(vms);
    renderTable(vms);
  } catch (err) {
    console.error("Failed to fetch VMs:", err);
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
  await Promise.all([refreshVMs(), refreshAlerts(), loadChartData()]);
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

// ─── Login Modal ──────────────────────────────────────────────────────────────

authBtn?.addEventListener("click", () => {
  loginModal.classList.toggle("hidden");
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
    loginModal.classList.add("hidden");
    authBtn.textContent = "👤 " + username;
    await pollAll();
  } catch (err) {
    loginError.textContent = err.message;
    loginError.style.display = "block";
  }
});

// Close modal on overlay click
loginModal?.addEventListener("click", (e) => {
  if (e.target === loginModal) loginModal.classList.add("hidden");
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
