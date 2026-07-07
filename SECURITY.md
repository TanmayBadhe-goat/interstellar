# SECURITY.md — Cloud VM Monitoring Dashboard

> Documents all security controls implemented in this project.  
> **Course Outcome 5 — Security & Access Control**

---

## 1. Authentication & Authorization

### API Authentication (JWT)
- All API endpoints (except `/health` and `/auth/token`) require a valid **JWT Bearer token**
- Tokens are signed with HS256 using a secret key stored as a Kubernetes Secret / environment variable
- Tokens expire after **60 minutes** — clients must re-authenticate
- Implemented in [`backend/auth.py`](./backend/auth.py)

```
POST /auth/token
Body: username=admin&password=admin123
Response: { "access_token": "<jwt>", "token_type": "bearer" }
```

### API Key (Demo Fallback)
- For quick demo / testing, an `API_KEY` environment variable can be used as a Bearer token
- Must be changed from the default value before any production deployment

### Kubernetes RBAC
- All services run in the `vm-dashboard` namespace
- In production, each service should have its own `ServiceAccount` with scoped RBAC roles

---

## 2. IAM / RBAC — Least Privilege

### AWS IAM Policy ([`docs/iam-policy.json`](./docs/iam-policy.json))
- Backend IAM role is granted **only** the specific DynamoDB and S3 actions it needs
- Explicit `Deny` for `s3:DeleteObject` and `s3:DeleteBucket` — prevents accidental data loss
- Scoped to specific ARNs (table name, bucket name) — no wildcard resource `*`
- Region-locked via `Condition: aws:RequestedRegion` — prevents lateral movement

### Azure RBAC Role ([`docs/azure-rbac-role.json`](./docs/azure-rbac-role.json))
- Custom role with only read/write to Cosmos DB + Blob Storage
- `NotActions` explicitly denies delete operations on storage and databases
- Scoped to a specific Resource Group — not the entire subscription

---

## 3. Network Security

### Docker Compose (Local)
- Only the frontend (port 3000) and backend Swagger docs (port 8000) are exposed to the host
- Agents (8001–8003) are on the internal `vm-net` Docker network — inaccessible from outside

### Kubernetes (Production)
- Agents use `ClusterIP` Services — only accessible within the cluster
- Backend uses `ClusterIP` — only the frontend and HPA can reach it
- Frontend uses `NodePort` / `LoadBalancer` — the only public entry point
- **Security Groups / NSGs** (AWS/Azure): allow inbound only on port 443 (HTTPS); all other ports blocked

### Recommended (Production)
```
Internet → [WAF] → [Load Balancer :443] → [Frontend Pod]
                                        → [Backend Pod (ClusterIP only)]
Backend  ─────────────────────────────→ [Agents (ClusterIP only)]
```

---

## 4. Encryption

### Data in Transit
- **Production**: All traffic served over **HTTPS/TLS** (ACM on AWS, Azure Front Door on Azure)
- **Local**: HTTP is used for simplicity — acceptable only for development
- JWT tokens are transmitted via the `Authorization` header over HTTPS

### Data at Rest
| Storage | Encryption |
|---------|-----------|
| S3 bucket | Server-Side Encryption with AES-256 (SSE-S3) |
| DynamoDB | AWS-managed encryption (enabled by default since 2018) |
| Azure Cosmos DB | Encryption at rest enabled by default |
| Azure Blob Storage | AES-256 encryption enabled on account creation |
| SQLite (local) | Not encrypted — local dev only, no sensitive data |
| Kubernetes Secrets | base64-encoded in etcd; **enable etcd encryption at rest** in production |

---

## 5. Secrets Management

| Environment | Approach |
|---|---|
| Local Docker | Environment variables in `docker-compose.yml` (`.gitignore` the file with real secrets) |
| Kubernetes | `k8s/secrets.yaml` — base64-encoded; use `kubectl create secret` to avoid committing values |
| AWS Production | **AWS Secrets Manager** — rotate automatically; inject via IAM role |
| Azure Production | **Azure Key Vault** — inject via Managed Identity (no credentials in code) |

### Key Rotation Recommendation
- `JWT_SECRET_KEY`: Rotate every **30 days** — all existing tokens invalidated on rotation
- `API_KEY`: Rotate every **90 days**
- DB passwords: Rotate every **90 days** using Secrets Manager auto-rotation

---

## 6. Input Validation

- FastAPI automatically validates all request parameters against Pydantic models
- Query parameters (`hours`, `limit`) are type-checked — malformed values return HTTP 422
- SQL injection is prevented by SQLAlchemy's parameterized queries (ORM)

---

## 7. Security Checklist for Production Deployment

- [ ] Change `JWT_SECRET_KEY` — use `openssl rand -hex 32`
- [ ] Change `API_KEY` — use `openssl rand -hex 24`
- [ ] Enable HTTPS on the load balancer / App Service
- [ ] Enable etcd encryption at rest on the Kubernetes cluster
- [ ] Move secrets from `secrets.yaml` to AWS Secrets Manager / Azure Key Vault
- [ ] Apply IAM policy from `docs/iam-policy.json` to the backend role
- [ ] Configure S3 bucket policies to block public access
- [ ] Enable CloudTrail / Azure Monitor audit logging
- [ ] Set up VPC/VNET with private subnets for backend and agents
- [ ] Enable MFA on all IAM/Azure AD accounts
- [ ] Enable S3 Object Lock for immutable audit logs

---

## 8. Threat Model Summary

| Threat | Mitigation |
|---|---|
| Unauthorized API access | JWT tokens + expiry |
| Stolen JWT token | Short expiry (60 min) + HTTPS in transit |
| Agent data spoofing | Agents accessible only within Docker/K8s network |
| Excessive privilege | IAM least-privilege policies |
| Data breach at rest | AES-256 encryption on S3/DynamoDB/Cosmos |
| Credential leakage | Secrets in environment variables, not source code |
| Denial of service | HPA auto-scaling + Kubernetes resource limits |
| SQL injection | SQLAlchemy parameterized queries |
