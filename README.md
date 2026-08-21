# Cloud VM Resource Monitoring Dashboard

> **Academic Mini-Project** — Cloud Computing & Data Engineering  
> Demonstrates: Virtualisation, PaaS, Cloud Storage/DB, Security, Docker, Kubernetes

---

## Architecture

```mermaid
graph TB
    subgraph VM_Layer["🖥️  VM Layer (Simulated)"]
        A1["VM-1 Agent<br/>psutil :8001"]
        A2["VM-2 Agent<br/>psutil :8002"]
        A3["VM-3 Agent<br/>psutil :8003"]
    end

    subgraph Backend["⚙️  Backend (PaaS — FastAPI)"]
        B["FastAPI Server :8000<br/>• Poll agents every 5s<br/>• REST: /vms /metrics /alerts<br/>• JWT Authentication"]
        DB[("SQLite / DynamoDB<br/>Time-series metrics")]
        S3["S3 / Blob Storage<br/>Log snapshots"]
    end

    subgraph Frontend["🌐  Frontend (Nginx)"]
        FE["HTML/JS Dashboard :3000<br/>• SVG gauges + Chart.js<br/>• Live polling every 5s<br/>• Alert banners"]
    end

    subgraph K8s["☸️  Kubernetes (Minikube / EKS)"]
        DEP["Deployments + Services<br/>HPA auto-scaler on backend"]
    end

    A1 -->|HTTP /metrics| B
    A2 -->|HTTP /metrics| B
    A3 -->|HTTP /metrics| B
    B  --> DB
    B  --> S3
    FE -->|REST + JWT| B
    K8s -.->|Orchestrates| Backend
    K8s -.->|Orchestrates| Frontend
    K8s -.->|Orchestrates| VM_Layer
```

---

## Course Outcome Mapping

| Outcome | Technology | Component |
|---------|-----------|-----------|
| 1 — Virtualisation | psutil agent | `/vm-agent/agent.py` |
| 2 — PaaS Backend | FastAPI + Uvicorn | `/backend/main.py` |
| 3 — Cloud DB & Storage | SQLite → DynamoDB + S3 | `/backend/database.py` |
| 4 — Frontend Visualisation | Chart.js + SVG gauges | `/frontend/` |
| 5 — Security & Access Control | JWT + IAM + RBAC | `/backend/auth.py`, `/docs/` |
| 6 — Containerisation | Docker | All `Dockerfile`s |
| 7 — Orchestration & Auto-scaling | Kubernetes + HPA | `/k8s/` |

---

## Project Structure

```
cloud-vm-dashboard/
├── vm-agent/           # Python psutil metrics exporter
│   ├── agent.py
│   ├── requirements.txt
│   └── Dockerfile
├── backend/            # FastAPI REST API
│   ├── main.py         # App entry point + background poller
│   ├── database.py     # SQLAlchemy setup
│   ├── models.py       # ORM models (VMInfo, MetricRecord, AlertRecord)
│   ├── auth.py         # JWT authentication
│   ├── seed_data.py    # 24h mock data seeder
│   ├── requirements.txt
│   └── Dockerfile
├── frontend/           # Vanilla HTML/CSS/JS dashboard
│   ├── index.html      # Main dashboard page
│   ├── css/style.css   # Dark glassmorphism theme
│   ├── js/
│   │   ├── app.js      # Main controller
│   │   ├── charts.js   # Chart.js line charts
│   │   └── api.js      # Backend HTTP client
│   ├── nginx.conf
│   └── Dockerfile
├── k8s/                # Kubernetes manifests
│   ├── namespace.yaml
│   ├── configmap.yaml
│   ├── secrets.yaml
│   ├── deployment.yaml
│   ├── service.yaml
│   └── hpa.yaml
├── docs/               # Policies & docs
│   ├── iam-policy.json
│   └── azure-rbac-role.json
├── docker-compose.yml
├── README.md
└── SECURITY.md
```

---

## 🚀 Quick Start — Run Locally with Docker

### Prerequisites
- [Docker Desktop](https://www.docker.com/products/docker-desktop/) installed and running

### 1. Clone / navigate to project
```bash
cd cloud-vm-dashboard
```

### 2. Start the entire stack
```bash
docker-compose up --build
```

This starts:
- 3 VM agents (ports 8001, 8002, 8003)
- FastAPI backend (host port 8010 → container port 8000) — seeds 24h of mock data automatically
- Nginx frontend (port 3000)

The frontend calls the backend through nginx's `/api/` proxy over the internal
Docker network, so the backend's host port is only needed for direct API/Swagger
access — remap it in `docker-compose.yml` if 8010 is also taken on your machine.

### 3. Open the dashboard
```
http://localhost:3000
```

Login credentials: **admin / admin123**

### 4. Explore the API docs (Swagger UI)
```
http://localhost:8010/docs
```

### 5. Stop everything
```bash
docker-compose down
```

---

## ☸️ Kubernetes Deployment (Minikube)

### Prerequisites
- [Minikube](https://minikube.sigs.k8s.io/docs/start/) installed
- [kubectl](https://kubernetes.io/docs/tasks/tools/) installed

### Steps

```bash
# 1. Start Minikube
minikube start

# 2. Point Docker to Minikube's registry (so it uses local images)
eval $(minikube docker-env)       # Linux/Mac
# Windows PowerShell:
# & minikube -p minikube docker-env | Invoke-Expression

# 3. Build images inside Minikube
docker build -t vm-dashboard/agent:latest   ./vm-agent
docker build -t vm-dashboard/backend:latest ./backend
docker build -t vm-dashboard/frontend:latest ./frontend

# 4. Enable metrics-server (required for HPA)
minikube addons enable metrics-server

# 5. Apply all K8s manifests
kubectl apply -f k8s/namespace.yaml
kubectl apply -f k8s/configmap.yaml
kubectl apply -f k8s/secrets.yaml
kubectl apply -f k8s/deployment.yaml
kubectl apply -f k8s/service.yaml
kubectl apply -f k8s/hpa.yaml

# 6. Check pods are running
kubectl get pods -n vm-dashboard

# 7. Open the dashboard
minikube service frontend-service -n vm-dashboard

# 8. Watch HPA auto-scaling
kubectl get hpa -n vm-dashboard -w
```

---

## ☁️ Cloud Deployment (AWS)

> ⚠️ **Paid resources required** — Use free-tier where possible.

### AWS Setup Steps

#### 1. DynamoDB Tables
```bash
# Metrics table
aws dynamodb create-table \
  --table-name vm-metrics \
  --attribute-definitions \
    AttributeName=vm_id,AttributeType=S \
    AttributeName=timestamp,AttributeType=S \
  --key-schema \
    AttributeName=vm_id,KeyType=HASH \
    AttributeName=timestamp,KeyType=RANGE \
  --billing-mode PAY_PER_REQUEST \
  --sse-specification Enabled=true

# Alerts table
aws dynamodb create-table \
  --table-name vm-alerts \
  --attribute-definitions AttributeName=id,AttributeType=S \
  --key-schema AttributeName=id,KeyType=HASH \
  --billing-mode PAY_PER_REQUEST
```

#### 2. S3 Bucket for Logs
```bash
aws s3api create-bucket \
  --bucket vm-monitoring-logs-$(aws sts get-caller-identity --query Account --output text) \
  --region us-east-1

# Enable server-side encryption
aws s3api put-bucket-encryption \
  --bucket <your-bucket> \
  --server-side-encryption-configuration '{"Rules":[{"ApplyServerSideEncryptionByDefault":{"SSEAlgorithm":"AES256"}}]}'

# Lifecycle rule — archive after 30 days, delete after 90
aws s3api put-bucket-lifecycle-configuration \
  --bucket <your-bucket> \
  --lifecycle-configuration file://docs/s3-lifecycle.json
```

#### 3. IAM Role for Backend
```bash
# Create role and attach the policy in docs/iam-policy.json
aws iam create-role --role-name VMMonitoringBackendRole \
  --assume-role-policy-document file://docs/trust-policy.json

aws iam put-role-policy --role-name VMMonitoringBackendRole \
  --policy-name VMMonitoringPolicy \
  --policy-document file://docs/iam-policy.json
```

#### 4. Deploy Backend on Elastic Beanstalk
```bash
# Set env var to use DynamoDB instead of SQLite
export DATABASE_URL="dynamodb://us-east-1"

pip install awsebcli
eb init -p python-3.11 vm-dashboard-backend
eb create production
eb deploy
```

#### 5. Deploy on EKS
```bash
# Create EKS cluster
eksctl create cluster --name vm-dashboard --region us-east-1 --nodes 2

# Same kubectl apply commands as Minikube section above
# Change service type from NodePort to LoadBalancer in service.yaml
```

---

## ☁️ Azure Deployment

> ⚠️ **Paid resources required** — Free-tier options noted below.

```bash
# Login
az login

# Create resource group
az group create --name vm-dashboard-rg --location eastus

# Create Cosmos DB (free tier available — 1 account per subscription)
az cosmosdb create \
  --name vm-dashboard-cosmos \
  --resource-group vm-dashboard-rg \
  --kind GlobalDocumentDB \
  --default-consistency-level Session

# Create Blob Storage
az storage account create \
  --name vmdashboardlogs \
  --resource-group vm-dashboard-rg \
  --sku Standard_LRS \
  --encryption-services blob

# Deploy backend on Azure App Service (Free F1 tier available)
az webapp up \
  --name vm-dashboard-api \
  --resource-group vm-dashboard-rg \
  --runtime PYTHON:3.11 \
  --sku F1

# Apply Azure RBAC role
az role definition create --role-definition @docs/azure-rbac-role.json
```

---

## Environment Variables Reference

| Variable | Default | Description |
|---|---|---|
| `DATABASE_URL` | `sqlite:///./metrics.db` | DB connection string |
| `AGENT_1_URL` | `http://agent1:8001` | Agent 1 base URL |
| `AGENT_2_URL` | `http://agent2:8002` | Agent 2 base URL |
| `AGENT_3_URL` | `http://agent3:8003` | Agent 3 base URL |
| `JWT_SECRET_KEY` | (default — change!) | JWT signing secret |
| `API_KEY` | (default — change!) | API key for demo access |
| `ALERT_CPU` | `85` | CPU alert threshold % |
| `ALERT_MEMORY` | `90` | Memory alert threshold % |
| `ALERT_DISK` | `80` | Disk alert threshold % |
| `POLL_INTERVAL` | `5` | Agent poll interval (seconds) |

---

## API Endpoints

| Method | Path | Auth | Description |
|---|---|---|---|
| POST | `/auth/token` | None | Get JWT token |
| GET | `/vms` | JWT | List all VMs + current stats |
| GET | `/vms/{id}/metrics` | JWT | Historical metrics (query: `hours`, `limit`) |
| GET | `/alerts` | JWT | Active alerts |
| POST | `/alerts/{id}/resolve` | JWT | Resolve an alert |
| GET | `/health` | None | Health check (K8s probe) |
| GET | `/docs` | None | Swagger UI |

---

## Built With

- **Backend**: Python 3.11, FastAPI, SQLAlchemy, python-jose, passlib, httpx
- **Frontend**: Vanilla HTML5/CSS3/JavaScript ES2022, Chart.js 4.4
- **Agent**: Python 3.11, psutil
- **Database**: SQLite (local) / DynamoDB or RDS (cloud)
- **Container**: Docker, Nginx
- **Orchestration**: Kubernetes, HPA
