# ---------------------------------------------------------------------------
# backend/Dockerfile
# Packages the FastAPI backend into a Docker image.
#
# Course Outcome 6 — Containerisation:
#   Each service has its own Dockerfile, enabling independent scaling,
#   versioning, and deployment — a core containerisation principle.
# ---------------------------------------------------------------------------

FROM python:3.11-slim

WORKDIR /app

# Install dependencies (cached layer)
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt

# Copy application source
COPY . .

# Run the seed script to pre-populate mock data, then start the server
# (In production, remove the seed step and use real agents)
CMD ["sh", "-c", "mkdir -p /app/data && python seed_data.py && uvicorn main:app --host 0.0.0.0 --port 8000"]

EXPOSE 8000
