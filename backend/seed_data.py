"""
seed_data.py — Mock data seeder for the Cloud VM Monitoring Dashboard.

Run this script once before starting the backend to pre-populate 24 hours of
realistic-looking historical metrics for all three simulated VMs.

Usage:
    python seed_data.py

Course Outcome 3 — Cloud Database Services:
  Demonstrates the time-series data model and shows how bulk historical data
  can be loaded.  In a cloud setup this would seed DynamoDB or RDS.
"""

import random
import sys
from datetime import datetime, timedelta, timezone

from database import Base, SessionLocal, engine
from models import AlertRecord, MetricRecord, VMInfo

# ---------------------------------------------------------------------------
# VM definitions — mirrors main.py VM_AGENTS
# ---------------------------------------------------------------------------
VMS = [
    {"id": "vm-1", "name": "VM-1 (Web Server)",  "ip": "10.0.0.1", "agent_url": "http://agent1:8001", "os": "Ubuntu 22.04 LTS"},
    {"id": "vm-2", "name": "VM-2 (App Server)",  "ip": "10.0.0.2", "agent_url": "http://agent2:8002", "os": "Ubuntu 22.04 LTS"},
    {"id": "vm-3", "name": "VM-3 (DB Server)",   "ip": "10.0.0.3", "agent_url": "http://agent3:8003", "os": "CentOS Stream 9"},
]

# ---------------------------------------------------------------------------
# Realistic baseline profiles per VM
# (base_cpu, base_mem, base_disk, spike_probability)
# ---------------------------------------------------------------------------
VM_PROFILES = {
    "vm-1": {"cpu_base": 35, "mem_base": 55, "disk_base": 42, "spike_prob": 0.12},
    "vm-2": {"cpu_base": 55, "mem_base": 70, "disk_base": 60, "spike_prob": 0.18},
    "vm-3": {"cpu_base": 20, "mem_base": 80, "disk_base": 75, "spike_prob": 0.06},
}

HOURS_OF_DATA    = 24
INTERVAL_SECONDS = 30   # one metric sample every 30 seconds


def realistic_value(base: float, spread: float = 12.0, spike_prob: float = 0.0) -> float:
    """Generate a realistic percentage value with optional random spikes."""
    val = base + random.gauss(0, spread / 3)
    if random.random() < spike_prob:
        val += random.uniform(20, 40)  # simulate a spike
    return round(max(0.0, min(100.0, val)), 2)


def seed():
    # Create tables
    Base.metadata.create_all(bind=engine)
    db = SessionLocal()

    if db.query(MetricRecord).first():
        print("Metrics already present — skipping seed (data persists across restarts).")
        db.close()
        return

    print("Seeding VM registry...")
    for vm in VMS:
        if not db.query(VMInfo).filter(VMInfo.id == vm["id"]).first():
            db.add(VMInfo(
                id        = vm["id"],
                name      = vm["name"],
                ip        = vm["ip"],
                agent_url = vm["agent_url"],
                os_info   = vm["os"],
                status    = "running",
            ))
    db.commit()

    total_points = int((HOURS_OF_DATA * 3600) / INTERVAL_SECONDS)
    now = datetime.now(timezone.utc)

    print(f"Seeding {total_points} metric records per VM ({HOURS_OF_DATA}h @ {INTERVAL_SECONDS}s interval)...")

    network_in_base  = {v["id"]: random.randint(500_000, 5_000_000) for v in VMS}
    network_out_base = {v["id"]: random.randint(100_000, 1_000_000) for v in VMS}

    for vm in VMS:
        profile = VM_PROFILES[vm["id"]]
        records = []

        for i in range(total_points):
            ts = now - timedelta(seconds=(total_points - i) * INTERVAL_SECONDS)

            # Simulate time-of-day patterns: higher load during 09:00-18:00
            hour = ts.hour
            daytime_factor = 1.3 if 9 <= hour <= 18 else 0.8

            cpu  = realistic_value(profile["cpu_base"]  * daytime_factor, spike_prob=profile["spike_prob"])
            mem  = realistic_value(profile["mem_base"]  * daytime_factor, spread=8)
            disk = realistic_value(profile["disk_base"] + i * 0.0002, spread=2)  # disk grows slowly

            # Cumulative network counters grow over time
            network_in_base[vm["id"]]  += random.randint(1000, 50000)
            network_out_base[vm["id"]] += random.randint(500,  20000)

            records.append(MetricRecord(
                vm_id       = vm["id"],
                timestamp   = ts.replace(tzinfo=None),  # SQLite stores naive datetimes
                cpu         = cpu,
                memory      = mem,
                disk        = disk,
                network_in  = network_in_base[vm["id"]],
                network_out = network_out_base[vm["id"]],
            ))

        db.bulk_save_objects(records)
        db.commit()
        print(f"  ✓ {vm['id']}: {len(records)} records")

    # Seed a few sample alerts
    print("Seeding sample alerts...")
    sample_alerts = [
        AlertRecord(vm_id="vm-2", metric="cpu",    value=87.3, threshold=85.0,
                    message="VM-2 (App Server) CPU at 87.3% (threshold 85.0%)",
                    fired_at=now - timedelta(minutes=15), resolved=0),
        AlertRecord(vm_id="vm-3", metric="disk",   value=81.2, threshold=80.0,
                    message="VM-3 (DB Server) DISK at 81.2% (threshold 80.0%)",
                    fired_at=now - timedelta(hours=2),   resolved=0),
        AlertRecord(vm_id="vm-1", metric="memory", value=91.5, threshold=90.0,
                    message="VM-1 (Web Server) MEMORY at 91.5% (threshold 90.0%)",
                    fired_at=now - timedelta(hours=5),   resolved=1),
    ]
    db.bulk_save_objects(sample_alerts)
    db.commit()

    db.close()
    print("\nSeed complete! Start the backend with: uvicorn main:app --reload")


if __name__ == "__main__":
    seed()
