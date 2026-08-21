/**
 * charts.js — Chart.js configuration and rendering for the VM Dashboard.
 *
 * Creates and updates four line charts per selected VM:
 *   CPU usage, Memory usage, Disk usage, Network I/O
 *
 * Course Outcome 4 — Frontend Visualisation:
 *   Demonstrates real-time charting of time-series infrastructure metrics
 *   using Chart.js, a widely-used open-source charting library.
 */

// Global Chart.js default overrides — off-white / off-black neutral theme
Chart.defaults.color = "#726C59";
Chart.defaults.borderColor = "#DEDACD";
Chart.defaults.font.family = "'Inter', sans-serif";

/** Shared chart options factory */
function lineOptions(label, color, yMax = 100) {
  return {
    type: "line",
    options: {
      responsive: true,
      maintainAspectRatio: false,
      animation: { duration: 400, easing: "easeInOutQuart" },
      interaction: { mode: "index", intersect: false },
      plugins: {
        legend: { display: false },
        tooltip: {
          backgroundColor: "#1C1A14",
          borderColor: color,
          borderWidth: 1,
          titleColor: "#F7F4EE",
          bodyColor: "#C7C2B0",
          padding: 10,
          cornerRadius: 3,
          callbacks: {
            title: (items) => new Date(items[0].label).toLocaleTimeString(),
            label: (item) => ` ${item.parsed.y.toFixed(1)}${yMax === 100 ? "%" : " KB/s"}`,
          },
        },
      },
      scales: {
        x: {
          grid: { color: "#EEEBE1" },
          ticks: {
            maxTicksLimit: 8,
            callback: (val, i, arr) => {
              // Only show time labels at even intervals
              const lbl = arr[i]?.label;
              if (!lbl) return "";
              return new Date(lbl).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
            },
          },
        },
        y: {
          min: 0,
          max: yMax,
          grid: { color: "#EEEBE1" },
          ticks: {
            callback: (v) => `${v}${yMax === 100 ? "%" : ""}`,
          },
        },
      },
    },
  };
}

/** Build a gradient fill for a chart dataset */
function buildGradient(ctx, color) {
  const grad = ctx.createLinearGradient(0, 0, 0, 200);
  // Parse hex color to rgba
  const r = parseInt(color.slice(1, 3), 16);
  const g = parseInt(color.slice(3, 5), 16);
  const b = parseInt(color.slice(5, 7), 16);
  grad.addColorStop(0,   `rgba(${r},${g},${b},0.25)`);
  grad.addColorStop(1,   `rgba(${r},${g},${b},0.0)`);
  return grad;
}

/** Hex colors for each metric — one accent (CPU) + muted neutrals, no gradients */
const COLORS = {
  cpu:         "#C3491C",  // accent — the headline metric
  memory:      "#2F6E6B",
  disk:        "#8C6115",
  network_in:  "#3F6B33",
  network_out: "#55636B",
};

/** Convert bytes/sec to KB/s for network display */
function toKBs(bytes) { return bytes / 1024; }

/** Chart instances keyed by metric name */
const charts = {};

/**
 * Initialise all four charts on the page.
 * Called once after the DOM is ready.
 */
export function initCharts() {
  const chartDefs = [
    { id: "chart-cpu",    metric: "cpu",    label: "CPU Usage %",     color: COLORS.cpu,    yMax: 100 },
    { id: "chart-memory", metric: "memory", label: "Memory Usage %",  color: COLORS.memory, yMax: 100 },
    { id: "chart-disk",   metric: "disk",   label: "Disk Usage %",    color: COLORS.disk,   yMax: 100 },
    { id: "chart-net",    metric: "net",    label: "Network KB/s",    color: COLORS.network_in, yMax: null },
  ];

  for (const def of chartDefs) {
    const canvas = document.getElementById(def.id);
    if (!canvas) continue;

    const ctx = canvas.getContext("2d");
    const baseOpts = lineOptions(def.label, def.color, def.yMax ?? undefined);

    if (def.metric === "net") {
      // Network chart has two datasets: in + out
      charts[def.metric] = new Chart(ctx, {
        ...baseOpts,
        data: {
          labels: [],
          datasets: [
            {
              label: "Network In",
              data: [],
              borderColor: COLORS.network_in,
              backgroundColor: buildGradient(ctx, COLORS.network_in),
              borderWidth: 2,
              pointRadius: 0,
              fill: true,
              tension: 0.4,
            },
            {
              label: "Network Out",
              data: [],
              borderColor: COLORS.network_out,
              backgroundColor: "transparent",
              borderWidth: 2,
              pointRadius: 0,
              fill: false,
              tension: 0.4,
              borderDash: [5, 3],
            },
          ],
        },
      });
    } else {
      charts[def.metric] = new Chart(ctx, {
        ...baseOpts,
        data: {
          labels: [],
          datasets: [
            {
              label: def.label,
              data: [],
              borderColor: def.color,
              backgroundColor: buildGradient(ctx, def.color),
              borderWidth: 2,
              pointRadius: 0,
              fill: true,
              tension: 0.4,
            },
          ],
        },
      });
    }
  }
}

/**
 * Update all charts with new metric records.
 * @param {Array} records — Array of metric objects from the API
 */
export function updateCharts(records) {
  if (!records || records.length === 0) return;

  const labels = records.map((r) => r.timestamp);

  // Calculate delta KB/s for network (derivative of cumulative counters)
  const netIn  = [];
  const netOut = [];
  for (let i = 1; i < records.length; i++) {
    const dt = (new Date(records[i].timestamp) - new Date(records[i-1].timestamp)) / 1000 || 1;
    netIn.push( Math.max(0, toKBs((records[i].network_in  - records[i-1].network_in)  / dt)));
    netOut.push(Math.max(0, toKBs((records[i].network_out - records[i-1].network_out) / dt)));
  }
  // Shift labels for network (one fewer point)
  const netLabels = labels.slice(1);

  const updates = {
    cpu:    { labels, data: [records.map((r) => r.cpu)] },
    memory: { labels, data: [records.map((r) => r.memory)] },
    disk:   { labels, data: [records.map((r) => r.disk)] },
    net:    { labels: netLabels, data: [netIn, netOut] },
  };

  for (const [metric, { labels: lbl, data }] of Object.entries(updates)) {
    const chart = charts[metric];
    if (!chart) continue;
    chart.data.labels = lbl;
    data.forEach((d, i) => {
      chart.data.datasets[i].data = d;
    });
    chart.update("none"); // skip animation on data refresh for performance
  }
}

/**
 * Animate chart update with smooth transition (used when switching VMs).
 */
export function animateChartUpdate(records) {
  if (!records || records.length === 0) return;

  const labels = records.map((r) => r.timestamp);
  const netIn  = [];
  const netOut = [];
  for (let i = 1; i < records.length; i++) {
    const dt = (new Date(records[i].timestamp) - new Date(records[i-1].timestamp)) / 1000 || 1;
    netIn.push( Math.max(0, toKBs((records[i].network_in  - records[i-1].network_in)  / dt)));
    netOut.push(Math.max(0, toKBs((records[i].network_out - records[i-1].network_out) / dt)));
  }

  const updates = {
    cpu:    { labels, data: [records.map((r) => r.cpu)] },
    memory: { labels, data: [records.map((r) => r.memory)] },
    disk:   { labels, data: [records.map((r) => r.disk)] },
    net:    { labels: labels.slice(1), data: [netIn, netOut] },
  };

  for (const [metric, { labels: lbl, data }] of Object.entries(updates)) {
    const chart = charts[metric];
    if (!chart) continue;
    chart.data.labels = lbl;
    data.forEach((d, i) => { chart.data.datasets[i].data = d; });
    chart.update(); // with default animation
  }
}
