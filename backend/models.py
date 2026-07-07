"""
models.py — SQLAlchemy ORM models (database tables) and Pydantic response schemas.

Course Outcome 3 — Cloud Database Services:
  The MetricRecord table stores the canonical time-series schema:
  vm_id | timestamp | cpu | memory | disk | network_in | network_out
  This maps directly to a DynamoDB table (vm_id as partition key, timestamp
  as sort key) or an Azure Cosmos DB container.
"""

from datetime import datetime
from typing import Optional

from sqlalchemy import Column, DateTime, Float, Integer, String, func
from sqlalchemy.orm import relationship

from database import Base


# ---------------------------------------------------------------------------
# ORM Models
# ---------------------------------------------------------------------------

class VMInfo(Base):
    """Stores static / semi-static metadata about each virtual machine."""
    __tablename__ = "vms"

    id          = Column(String, primary_key=True, index=True)   # e.g. "vm-1"
    name        = Column(String, nullable=False)                  # "VM-1 (local)"
    ip          = Column(String, nullable=False)
    agent_url   = Column(String, nullable=False)                  # http://agent1:8001
    status      = Column(String, default="running")               # running / stopped
    os_info     = Column(String, default="Linux (simulated)")
    created_at  = Column(DateTime, default=func.now())


class MetricRecord(Base):
    """
    One row per polling cycle per VM — the core time-series fact table.
    Schema mirrors DynamoDB / CosmosDB structure for easy cloud migration.
    """
    __tablename__ = "metrics"

    id          = Column(Integer, primary_key=True, autoincrement=True)
    vm_id       = Column(String, index=True, nullable=False)
    timestamp   = Column(DateTime, default=func.now(), index=True)
    cpu         = Column(Float, nullable=False)      # percentage 0-100
    memory      = Column(Float, nullable=False)      # percentage 0-100
    disk        = Column(Float, nullable=False)      # percentage 0-100
    network_in  = Column(Float, nullable=False)      # bytes (cumulative)
    network_out = Column(Float, nullable=False)      # bytes (cumulative)


class AlertRecord(Base):
    """Fired alerts — stored so the frontend can show alert history."""
    __tablename__ = "alerts"

    id          = Column(Integer, primary_key=True, autoincrement=True)
    vm_id       = Column(String, index=True, nullable=False)
    metric      = Column(String, nullable=False)     # "cpu" | "memory" | "disk"
    value       = Column(Float, nullable=False)
    threshold   = Column(Float, nullable=False)
    message     = Column(String, nullable=False)
    fired_at    = Column(DateTime, default=func.now())
    resolved    = Column(Integer, default=0)         # 0=active, 1=resolved
