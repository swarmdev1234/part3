# SwarmDev Monitoring Service (`swarmdev-monitoring`)

[![TypeScript](https://img.shields.io/badge/TypeScript-5.7-blue.svg)](https://www.typescriptlang.org/)
[![Node.js](https://img.shields.io/badge/Node.js-22%2B-green.svg)](https://nodejs.org/)
[![Fastify](https://img.shields.io/badge/Fastify-5.2-black.svg)](https://www.fastify.io/)
[![BullMQ](https://img.shields.io/badge/BullMQ-5.41-red.svg)](https://docs.bullmq.io/)
[![MongoDB](https://img.shields.io/badge/MongoDB-7.0-47A248.svg)](https://www.mongodb.com/)

Part 3 of the **SwarmDev** platform. `swarmdev-monitoring` ingests agent lifecycle events, execution logs, progress updates, and heartbeats through an authenticated HTTP API, processes them asynchronously with BullMQ + Redis, persists immutable event history and derived session summaries in MongoDB, detects stale heartbeats, and distributes live updates over Server-Sent Events (SSE).

---

## Architecture

```text
Agent Worker / AOL
        │
        │  POST /internal/v1/events (authenticated, Zod-validated, scrubbed)
        ▼
  Monitoring API (Fastify)  ──► 202 Accepted
        │
        ▼
  Redis + BullMQ (agent.events.v1, exponential backoff + DLQ)
        │
        ▼
  Event Worker (idempotent via unique eventId)
        ├──► MongoDB (agent_events + out-of-order-safe agent_sessions)
        └──► Realtime Publisher (Redis Pub/Sub) ──► SSE Streams (/api/v1/agents/:id/stream)
```

- **Observes, never controls:** Monitoring never manages Kubernetes Jobs or GitHub App operations.
- **Immutable history vs. derived state:** Raw events are stored immutably in `agent_events`. `agent_sessions` enforces state rank progression so delayed or out-of-order events cannot overwrite terminal states (`COMPLETED`, `FAILED`, `CANCELLED`, `TIMED_OUT`).
- **Secret redaction:** Tokens (`ghs_*`, `AIza*`, `sk-*`, `Bearer ...`, private keys, sensitive object keys) are automatically scrubbed before queuing, persistence, and logging.

---

## Project Structure

```text
swarmdev-part3/
├── src/
│   ├── app.ts                         # Fastify setup, security middleware, Swagger
│   ├── server.ts                      # Entrypoint (SERVICE_MODE=all|api|worker)
│   ├── config/env.ts                  # Zod-validated configuration
│   ├── infrastructure/
│   │   ├── mongodb/                   # Connection, models, and indexes
│   │   ├── redis/                     # Redis client & health probe
│   │   └── queues/                    # BullMQ queue, exponential backoff, worker, DLQ
│   ├── modules/
│   │   ├── events/                    # Discriminated union schemas, ingestion, processor
│   │   ├── agents/                    # State machine, repository, routes, heartbeat monitor
│   │   ├── logs/                      # Paginated log querying
│   │   ├── realtime/                  # Redis Pub/Sub + SSE endpoints & replay buffer
│   │   └── health/                    # /health, /ready, /metrics
│   └── shared/                        # Auth middleware, AppError, Pino logger, redaction
├── scripts/demo-events.ts             # Success & failure lifecycle simulator
├── tests/                             # Unit, integration, and E2E tests
├── Dockerfile
├── docker-compose.yml                 # MongoDB, Redis, API, and Worker services
├── .env.example
└── INTEGRATION.md
```

---

## Quickstart (Local Development)

### 1. Start with Docker Compose (Standalone)
```bash
cp .env.example .env
docker compose up --build
```
This starts `monitoring-mongo` (`27018`), `monitoring-redis` (`6380`), `monitoring-api` (`3003`), and `monitoring-worker`.

### 2. Run Integrated with `swarmdev-part1` and `swarmdev-part2`
Without modifying `swarmdev-part1` or `swarmdev-part2`, use `docker-compose.integrated.yml` so `monitoring-api` replaces `monitoring-mock` on `swarmdev-part1_swarmdev-network` and forwards verified lifecycle updates to `core-backend:3000`:

```bash
# 1. Start Part 1 (Core Backend, MongoDB, Redis)
cd ../swarmdev-part1 && docker compose up -d

# 2. Start Part 3 (Monitoring API + Worker integrated onto Part 1 network)
cd ../swarmdev-part3
docker compose -f docker-compose.yml -f docker-compose.integrated.yml up -d --build

# 3. Start Part 2 (AOL only — skip Part 2's monitoring-mock container)
cd ../swarmdev-part2 && docker compose up -d --no-deps aol
```

### 3. Run Locally with Node.js (20/22+)
Ensure MongoDB (`27017`) and Redis (`6379`) are running, then:
```bash
cp .env.example .env
npm install
npm run build
npm run dev
```

OpenAPI documentation is available at `http://localhost:3003/docs`.

---

## Running the Demo Simulator

With the service running on port `3003`:

```bash
# Simulate a full successful agent lifecycle
npm run demo

# Simulate a failed agent execution
npm run demo:fail
```

---

## Running Automated Tests

All unit, integration, and end-to-end tests run offline using `mongodb-memory-server` and in-memory queue/SSE adapters:

```bash
npm run typecheck
npm test
```

---

## Example API Requests

### Ingest Event (Internal)
```bash
curl -X POST http://localhost:3003/internal/v1/events \
  -H "Content-Type: application/json" \
  -H "Authorization: Bearer dev-monitoring-secret-key-12345" \
  -d '{
    "eventId": "evt_demo_001",
    "schemaVersion": 1,
    "eventType": "AGENT_STARTED",
    "agentId": "agent_demo_1",
    "userId": "user_1",
    "timestamp": "2026-12-11T00:00:00.000Z",
    "source": "aol",
    "severity": "info",
    "message": "Agent container started",
    "metadata": { "podName": "agent-demo-1-pod" }
  }'
```

### Query Agent Summary, Events, Timeline, Logs & Health (BFF / User)
```bash
# List monitored agents
curl -H "X-Service-Token: swarmdev_bff_internal_token_secret" \
     -H "X-User-Id: user_1" \
     "http://localhost:3003/api/v1/agents?status=RUNNING&page=1&limit=20"

# Summary, events, logs, timeline, health
curl -H "X-Service-Token: swarmdev_bff_internal_token_secret" -H "X-User-Id: user_1" http://localhost:3003/api/v1/agents/agent_demo_1
curl -H "X-Service-Token: swarmdev_bff_internal_token_secret" -H "X-User-Id: user_1" http://localhost:3003/api/v1/agents/agent_demo_1/events
curl -H "X-Service-Token: swarmdev_bff_internal_token_secret" -H "X-User-Id: user_1" http://localhost:3003/api/v1/agents/agent_demo_1/logs
curl -H "X-Service-Token: swarmdev_bff_internal_token_secret" -H "X-User-Id: user_1" http://localhost:3003/api/v1/agents/agent_demo_1/timeline
curl -H "X-Service-Token: swarmdev_bff_internal_token_secret" -H "X-User-Id: user_1" http://localhost:3003/api/v1/agents/agent_demo_1/health

# Live SSE stream
curl -N -H "X-Service-Token: swarmdev_bff_internal_token_secret" -H "X-User-Id: user_1" http://localhost:3003/api/v1/agents/agent_demo_1/stream
```
