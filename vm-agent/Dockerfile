# ---------------------------------------------------------------------------
# vm-agent/Dockerfile
# Containerises the psutil metrics agent.
# A single image is reused for all three simulated VMs — each instance is
# configured differently via environment variables in docker-compose.yml.
# ---------------------------------------------------------------------------

FROM python:3.11-slim

# Set working directory
WORKDIR /app

# Install dependencies first (layer-caching friendly)
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt

# Copy agent source
COPY agent.py .

# Default port — overridden per-instance in docker-compose
EXPOSE 8001

# Run the agent
CMD ["python", "agent.py"]
