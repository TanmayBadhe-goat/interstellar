"""
database.py — SQLAlchemy setup for the monitoring backend.

Uses SQLite for local / free-tier operation.  To switch to a cloud database
(AWS RDS PostgreSQL or Azure Database for PostgreSQL) simply replace the
DATABASE_URL environment variable — all ORM code stays identical.

Course Outcome 3 — Cloud Database Services:
  Demonstrates time-series metric storage with a clearly defined schema
  (vm_id, timestamp, cpu, memory, disk, network_in, network_out).
  The same schema maps 1-to-1 to a DynamoDB table or CosmosDB container.
"""

import os

from sqlalchemy import create_engine
from sqlalchemy.orm import DeclarativeBase, sessionmaker

# ---------------------------------------------------------------------------
# CLOUD:  Set DATABASE_URL to a PostgreSQL / MySQL connection string to use
#         AWS RDS or Azure Database.  Example:
#         postgresql://user:pass@rds-endpoint:5432/vmmetrics
# LOCAL:  Defaults to a SQLite file in the current directory.
# ---------------------------------------------------------------------------
DATABASE_URL = os.getenv("DATABASE_URL", "sqlite:///./metrics.db")

# check_same_thread=False is needed only for SQLite in a multi-threaded context
connect_args = {"check_same_thread": False} if DATABASE_URL.startswith("sqlite") else {}

engine = create_engine(DATABASE_URL, connect_args=connect_args)

SessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine)


class Base(DeclarativeBase):
    pass


def get_db():
    """FastAPI dependency — yields a database session and closes it on exit."""
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()
