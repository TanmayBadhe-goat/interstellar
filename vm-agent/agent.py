"""
VM Metrics Agent — cloud-vm-dashboard / vm-agent
=================================================
A lightweight HTTP server that exposes real system metrics (CPU, memory, disk,
network I/O) via a single GET /metrics endpoint.

In production each VM runs one instance of this agent.  For local development /
demo purposes, docker-compose spins up three copies on ports 8001, 8002 and 8003
so the backend can poll all three as if they were separate machines.

Course Outcome 1 — Virtualisation & Metrics Collection:
  Demonstrates how a per-VM agent collects host-level resource data and exposes it
  over HTTP for centralised aggregation by the monitoring backend.
"""

import json
import os
import time
from datetime import datetime, timezone
from http.server import BaseHTTPRequestHandler, HTTPServer

import psutil  # pip install psutil

# ---------------------------------------------------------------------------
# Configuration — override via environment variables
# ---------------------------------------------------------------------------
VM_ID   = os.getenv("VM_ID",   "vm-1")          # logical VM identifier
VM_NAME = os.getenv("VM_NAME", "VM-1 (local)")   # human-readable label
VM_IP   = os.getenv("VM_IP",   "127.0.0.1")      # reported IP address
# PORT (set by hosts like Render) takes priority over AGENT_PORT (docker-compose)
PORT    = int(os.getenv("PORT") or os.getenv("AGENT_PORT", "8001"))

# CPU usage is measured over a 1-second interval for accuracy
CPU_INTERVAL = float(os.getenv("CPU_INTERVAL", "1.0"))

# ---------------------------------------------------------------------------
# Startup time — used to calculate uptime
# ---------------------------------------------------------------------------
_START_TIME = time.time()


def collect_metrics() -> dict:
    """
    Gather current system resource metrics.

    Returns a dictionary with keys:
        vm_id, vm_name, ip, timestamp,
        cpu (%), memory (%), disk (%), network_in (bytes), network_out (bytes),
        uptime_seconds
    """
    # -- CPU ------------------------------------------------------------------
    cpu_percent = psutil.cpu_percent(interval=CPU_INTERVAL)

    # -- Memory ---------------------------------------------------------------
    mem = psutil.virtual_memory()
    memory_percent = mem.percent

    # -- Disk -----------------------------------------------------------------
    disk = psutil.disk_usage("/")
    disk_percent = disk.percent

    # -- Network I/O ----------------------------------------------------------
    net = psutil.net_io_counters()
    network_in  = net.bytes_recv   # total bytes received since boot
    network_out = net.bytes_sent   # total bytes sent since boot

    return {
        "vm_id":          VM_ID,
        "vm_name":        VM_NAME,
        "ip":             VM_IP,
        "timestamp":      datetime.now(timezone.utc).isoformat(),
        "cpu":            round(cpu_percent, 2),
        "memory":         round(memory_percent, 2),
        "disk":           round(disk_percent, 2),
        "network_in":     network_in,
        "network_out":    network_out,
        "uptime_seconds": int(time.time() - _START_TIME),
    }


# ---------------------------------------------------------------------------
# HTTP Request Handler
# ---------------------------------------------------------------------------
class MetricsHandler(BaseHTTPRequestHandler):
    """Minimal HTTP handler — only serves GET /metrics and GET /health."""

    def log_message(self, format, *args):  # noqa: A002
        """Suppress default access log spam; use our own minimal log."""
        print(f"[{VM_ID}] {self.address_string()} - {format % args}")

    def _send_json(self, status: int, payload: dict):
        body = json.dumps(payload, indent=2).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type",  "application/json")
        self.send_header("Content-Length", str(len(body)))
        # Allow cross-origin requests so the backend can poll from any host
        self.send_header("Access-Control-Allow-Origin", "*")
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):  # noqa: N802
        if self.path == "/metrics":
            try:
                data = collect_metrics()
                self._send_json(200, data)
            except Exception as exc:  # pragma: no cover
                self._send_json(500, {"error": str(exc)})

        elif self.path == "/health":
            self._send_json(200, {"status": "ok", "vm_id": VM_ID})

        else:
            self._send_json(404, {"error": "not found"})


# ---------------------------------------------------------------------------
# Entry point
# ---------------------------------------------------------------------------
if __name__ == "__main__":
    server = HTTPServer(("0.0.0.0", PORT), MetricsHandler)
    print(f"[{VM_ID}] Metrics agent listening on port {PORT}")
    print(f"[{VM_ID}] GET http://0.0.0.0:{PORT}/metrics")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print(f"\n[{VM_ID}] Agent stopped.")
