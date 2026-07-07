"""
main.py — FastAPI application entry point for the VM Monitoring Backend.

Course Outcome 2 — PaaS Backend:
  This FastAPI app would be deployed on AWS Elastic Beanstalk or Azure App Service
  in production.  Locally it runs via Uvicorn inside a Docker container.

Course Outcome 6 — Containerisation:
  The backend is packaged as a Docker image (see Dockerfile) and can be run
  standalone or as part of the docker-compose / Kubernetes stack.
"""

import asyncio
import logging
import os
from contextlib import asynccontextmanager
from datetime import datetime, timedelta

import httpx
from fastapi import Depends, FastAPI, HTTPException, status
from fastapi.middleware.cors import CORSMiddleware
from fastapi.security import OAuth2PasswordRequestForm
from sqlalchemy.orm import Session

from auth import authenticate_user, create_access_token, get_current_user, ACCESS_TOKEN_EXPIRE_MINUTES
from database import Base, engine, get_db
from models import AlertRecord, MetricRecord, VMInfo

# ---------------------------------------------------------------------------
# Logging
# ---------------------------------------------------------------------------
logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
log = logging.getLogger(__name__)

# ---------------------------------------------------------------------------
# Alert thresholds — configurable via environment variables
# ---------------------------------------------------------------------------
ALERT_CPU_THRESHOLD    = float(os.getenv("ALERT_CPU",    "85.0"))
ALERT_MEMORY_THRESHOLD = float(os.getenv("ALERT_MEMORY", "90.0"))
ALERT_DISK_THRESHOLD   = float(os.getenv("ALERT_DISK",   "80.0"))

# How often the background collector polls each agent (seconds)
POLL_INTERVAL = int(os.getenv("POLL_INTERVAL", "5"))

# ---------------------------------------------------------------------------
# VM agent registry — populated from environment / defaults
# ---------------------------------------------------------------------------
VM_AGENTS = [
    {"id": "vm-1", "name": "VM-1 (Web Server)",   "ip": "10.0.0.1", "agent_url": os.getenv("AGENT_1_URL", "http://agent1:8001"), "os": "Ubuntu 22.04 LTS"},
    {"id": "vm-2", "name": "VM-2 (App Server)",   "ip": "10.0.0.2", "agent_url": os.getenv("AGENT_2_URL", "http://agent2:8002"), "os": "Ubuntu 22.04 LTS"},
    {"id": "vm-3", "name": "VM-3 (DB Server)",    "ip": "10.0.0.3", "agent_url": os.getenv("AGENT_3_URL", "http://agent3:8003"), "os": "CentOS Stream 9"},
]


# ---------------------------------------------------------------------------
# Background metrics collector
# ---------------------------------------------------------------------------
async def collect_from_agent(vm: dict, db: Session):
    """Poll one agent, persist the metrics row, and fire alerts if needed."""
    try:
        async with httpx.AsyncClient(timeout=4.0) as client:
            resp = await client.get(f"{vm['agent_url']}/metrics")
            resp.raise_for_status()
            data = resp.json()

        record = MetricRecord(
            vm_id       = vm["id"],
            cpu         = data["cpu"],
            memory      = data["memory"],
            disk        = data["disk"],
            network_in  = data["network_in"],
            network_out = data["network_out"],
        )
        db.add(record)

        # -- Alert detection -------------------------------------------------
        checks = [
            ("cpu",    data["cpu"],    ALERT_CPU_THRESHOLD),
            ("memory", data["memory"], ALERT_MEMORY_THRESHOLD),
            ("disk",   data["disk"],   ALERT_DISK_THRESHOLD),
        ]
        for metric, value, threshold in checks:
            if value >= threshold:
                alert = AlertRecord(
                    vm_id     = vm["id"],
                    metric    = metric,
                    value     = round(value, 2),
                    threshold = threshold,
                    message   = f"{vm['name']} {metric.upper()} at {value:.1f}% (threshold {threshold}%)",
                )
                db.add(alert)
                log.warning("ALERT: %s", alert.message)

        db.commit()

        # -- Update VM status to running ---
        vm_row = db.query(VMInfo).filter(VMInfo.id == vm["id"]).first()
        if vm_row:
            vm_row.status = "running"
            db.commit()

    except Exception as exc:
        log.warning("Could not reach agent %s: %s", vm["id"], exc)
        # Mark VM as stopped when unreachable
        db_local = next(get_db())
        vm_row = db_local.query(VMInfo).filter(VMInfo.id == vm["id"]).first()
        if vm_row:
            vm_row.status = "stopped"
            db_local.commit()


async def metrics_collector():
    """Infinite background loop — polls all agents every POLL_INTERVAL seconds."""
    log.info("Metrics collector started (interval=%ds)", POLL_INTERVAL)
    while True:
        db = next(get_db())
        tasks = [collect_from_agent(vm, db) for vm in VM_AGENTS]
        await asyncio.gather(*tasks, return_exceptions=True)
        await asyncio.sleep(POLL_INTERVAL)


# ---------------------------------------------------------------------------
# App lifespan — initialise DB and start background collector
# ---------------------------------------------------------------------------
@asynccontextmanager
async def lifespan(app: FastAPI):
    # Create all tables
    Base.metadata.create_all(bind=engine)

    # Seed VM registry
    db = next(get_db())
    for vm in VM_AGENTS:
        if not db.query(VMInfo).filter(VMInfo.id == vm["id"]).first():
            db.add(VMInfo(
                id        = vm["id"],
                name      = vm["name"],
                ip        = vm["ip"],
                agent_url = vm["agent_url"],
                os_info   = vm.get("os", "Linux"),
                status    = "stopped",
            ))
    db.commit()
    log.info("Database initialised")

    # Start background polling task
    collector_task = asyncio.create_task(metrics_collector())
    yield
    collector_task.cancel()


# ---------------------------------------------------------------------------
# FastAPI app
# ---------------------------------------------------------------------------
app = FastAPI(
    title="Cloud VM Monitoring API",
    description="REST API for the Cloud VM Resource Monitoring Dashboard",
    version="1.0.0",
    lifespan=lifespan,
)

# CORS — allow the frontend (served on a different port) to call the API
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],   # Restrict to specific domain in production
    allow_methods=["*"],
    allow_headers=["*"],
)


# ---------------------------------------------------------------------------
# Auth endpoint
# ---------------------------------------------------------------------------
@app.post("/auth/token", tags=["auth"], summary="Get JWT access token")
async def login(
    form_data: OAuth2PasswordRequestForm = Depends(),
):
    """
    Exchange username + password for a JWT bearer token.
    Demo credentials: admin / admin123
    """
    user = authenticate_user(form_data.username, form_data.password)
    if not user:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Incorrect username or password",
            headers={"WWW-Authenticate": "Bearer"},
        )
    token = create_access_token(
        {"sub": user["username"]},
        expires_delta=timedelta(minutes=ACCESS_TOKEN_EXPIRE_MINUTES),
    )
    return {"access_token": token, "token_type": "bearer"}


# ---------------------------------------------------------------------------
# VM endpoints
# ---------------------------------------------------------------------------
@app.get("/vms", tags=["vms"], summary="List all VMs with current status")
async def list_vms(db: Session = Depends(get_db), _=Depends(get_current_user)):
    """Returns all registered VMs with their last known status."""
    vms = db.query(VMInfo).all()
    result = []
    for vm in vms:
        # Get most recent metric row for this VM
        latest = (
            db.query(MetricRecord)
            .filter(MetricRecord.vm_id == vm.id)
            .order_by(MetricRecord.timestamp.desc())
            .first()
        )
        entry = {
            "id":     vm.id,
            "name":   vm.name,
            "ip":     vm.ip,
            "status": vm.status,
            "os":     vm.os_info,
            "agent_url": vm.agent_url,
        }
        if latest:
            entry["cpu"]     = latest.cpu
            entry["memory"]  = latest.memory
            entry["disk"]    = latest.disk
            entry["network_in"]  = latest.network_in
            entry["network_out"] = latest.network_out
            entry["last_seen"]   = latest.timestamp.isoformat()
        result.append(entry)
    return result


@app.get("/vms/{vm_id}/metrics", tags=["vms"], summary="Historical metrics for a VM")
async def get_metrics(
    vm_id: str,
    hours: int = 1,
    limit: int = 200,
    db: Session = Depends(get_db),
    _=Depends(get_current_user),
):
    """
    Returns up to `limit` metric records for the given VM from the last `hours` hours.
    Use ?hours=24 for the daily view.
    """
    since = datetime.utcnow() - timedelta(hours=hours)
    records = (
        db.query(MetricRecord)
        .filter(MetricRecord.vm_id == vm_id, MetricRecord.timestamp >= since)
        .order_by(MetricRecord.timestamp.asc())
        .limit(limit)
        .all()
    )
    return [
        {
            "timestamp":   r.timestamp.isoformat(),
            "cpu":         r.cpu,
            "memory":      r.memory,
            "disk":        r.disk,
            "network_in":  r.network_in,
            "network_out": r.network_out,
        }
        for r in records
    ]


# ---------------------------------------------------------------------------
# Alerts endpoint
# ---------------------------------------------------------------------------
@app.get("/alerts", tags=["alerts"], summary="Recent unresolved alerts")
async def get_alerts(
    limit: int = 50,
    db: Session = Depends(get_db),
    _=Depends(get_current_user),
):
    """Returns the most recent unresolved alerts across all VMs."""
    alerts = (
        db.query(AlertRecord)
        .filter(AlertRecord.resolved == 0)
        .order_by(AlertRecord.fired_at.desc())
        .limit(limit)
        .all()
    )
    return [
        {
            "id":        a.id,
            "vm_id":     a.vm_id,
            "metric":    a.metric,
            "value":     a.value,
            "threshold": a.threshold,
            "message":   a.message,
            "fired_at":  a.fired_at.isoformat(),
        }
        for a in alerts
    ]


@app.post("/alerts/{alert_id}/resolve", tags=["alerts"], summary="Resolve an alert")
async def resolve_alert(
    alert_id: int,
    db: Session = Depends(get_db),
    _=Depends(get_current_user),
):
    alert = db.query(AlertRecord).filter(AlertRecord.id == alert_id).first()
    if not alert:
        raise HTTPException(status_code=404, detail="Alert not found")
    alert.resolved = 1
    db.commit()
    return {"resolved": True}


# ---------------------------------------------------------------------------
# Health check (no auth required — used by K8s liveness probe)
# ---------------------------------------------------------------------------
@app.get("/health", tags=["system"], include_in_schema=False)
async def health():
    return {"status": "ok"}
