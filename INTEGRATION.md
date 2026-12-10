# SwarmDev Monitoring Service — Integration Contracts (`v1`)

This document defines the versioned integration contracts between **`swarmdev-monitoring`** and the other three SwarmDev repositories:

- `swarmdev-aol` (Agent Orchestration Layer)
- `agent-worker` (Containerized Execution Worker inside `swarmdev-aol`)
- `swarmdev-app` (BFF and Frontend)
- `swarmdev-core` (Core Backend)

---

## 1. Ingestion Contract: `swarmdev-aol` & Agent Workers → `swarmdev-monitoring`

### 1.1 Endpoint & Authentication
- **Primary Endpoint:** `POST /internal/v1/events`
- **Compatibility Alias:** `POST /internal/v1/agents/events`
- **Authentication Headers (either supported):**
  - `Authorization: Bearer <MONITORING_SERVICE_AUTH_SECRET>`
  - `X-Service-Token: <MONITORING_SERVICE_AUTH_SECRET>`
- **Optional Scoping Header (for workers):**
  - `X-Agent-Id: <agentId>` — If present, Monitoring rejects any event whose body `agentId` does not match the header (`403 Forbidden`).
- **Payload Size Limit:** `262144` bytes (`256 KiB`, configurable via `EVENT_MAX_PAYLOAD_BYTES`).

### 1.2 Acknowledgement Format (`202 Accepted`)
The ingestion handler validates the schema, scrubs credentials, and places the event onto the BullMQ queue `agent.events.v1` without blocking on MongoDB writes.

```json
{
  "accepted": true,
  "status": "accepted",
  "eventId": "evt_1796926100_abc123",
  "agentId": "agent_0123456789ab",
  "jobId": "evt_1796926100_abc123",
  "ingestedAt": "2026-12-11T00:00:00.120Z"
}
```

### 1.3 Retry, Deduplication, and Timeout Behavior
- **Caller Retry:** If the caller receives `5xx` or times out (recommended client timeout: `3000ms`), it may safely retry with the **exact same `eventId`**.
- **Queue Deduplication:** BullMQ uses `jobId = eventId`.
- **Database Idempotency:** MongoDB `agent_events` enforces a unique index on `eventId`. Retries and duplicate deliveries never create duplicate records or double-increment `agent_sessions.eventCount`.
- **Worker Retries & DLQ:** Failed processing jobs retry with exponential backoff (`QUEUE_RETRY_ATTEMPTS=5`, `QUEUE_BACKOFF_DELAY_MS=1000`). Exhausted jobs are copied to BullMQ queue `agent.events.dlq.v1` and persisted in `agent_dead_letter_events`.

### 1.4 Versioned Event Envelope (`schemaVersion: 1`)
Both `metadata` and `payload` (compatibility alias used by `swarmdev-aol`) are accepted and normalized to `metadata`.

| Field | Required | Type | Description |
|---|---|---|---|
| `eventId` | Yes | `string` | Globally unique event identifier for deduplication |
| `schemaVersion` | Yes | `1` | Schema version literal |
| `eventType` | Yes | `MonitoringEventType` | Discriminated union event type |
| `agentId` | Yes | `string` | Agent execution identifier |
| `executionId` | No | `string` | Execution run identifier (sent by AOL/workers) |
| `correlationId` | No | `string` | Distributed tracing correlation ID |
| `projectId` | No | `string` | Project workspace ID |
| `taskId` | No | `string` | Associated task ID |
| `repositoryId` | No | `string` | Associated repository ID |
| `installationId` | No | `number` | GitHub App installation ID |
| `userId` | No | `string` | Owning user ID for BFF authorization |
| `timestamp` | Yes | `ISO-8601 UTC` | Original event emission timestamp |
| `source` | Yes | `'aol' \| 'agent-worker'` | Emitting component |
| `severity` | Yes | `'debug' \| 'info' \| 'warn' \| 'error'` | Log/event severity |
| `message` | Yes | `string` | Human-readable description |
| `metadata` | No | `object` | Structured event-specific payload |

### 1.5 Supported Event Types & Representative Examples

#### Lifecycle Events
- `AGENT_CREATED`, `AGENT_QUEUED`, `AGENT_PROVISIONING`, `AGENT_STARTING`, `AGENT_STARTED`, `AGENT_COMPLETED`, `AGENT_FAILED`, `AGENT_CANCELLED`, `AGENT_TIMED_OUT`

```json
{
  "eventId": "evt_1001",
  "schemaVersion": 1,
  "eventType": "AGENT_COMPLETED",
  "agentId": "agent_123",
  "executionId": "exec_123",
  "correlationId": "corr_123",
  "taskId": "task_42",
  "repositoryId": "repo_99",
  "userId": "user_42",
  "timestamp": "2026-12-11T00:05:00.000Z",
  "source": "aol",
  "severity": "info",
  "message": "Agent execution completed successfully",
  "metadata": {
    "summary": "Fixed auth token expiration bug",
    "pullRequestNumber": 15,
    "pullRequestUrl": "https://github.com/example-org/repo/pull/15",
    "branchName": "swarmdev/agent_123",
    "commitSha": "9f837782f132714506b3a0f3ff125300aa4b"
  }
}
```

#### Execution Events
- `AGENT_PROGRESS` (`progress`: 0-100, `stage`, `step`)
- `AGENT_LOG` (`stream`: `'stdout' | 'stderr'`, `line`, `stage`)
- `AGENT_MESSAGE` (`stage`)
- `AGENT_HEARTBEAT` (`uptimeSeconds`, `uptimeMs`, `memoryUsageMb`)
- `AGENT_ERROR` (`error`, `code`, `recoverable`)
- `AGENT_WARNING` (`code`)
- `CONTAINER_STARTED`, `DEPENDENCIES_INSTALLED`, `COMMAND_EXECUTED`, `TESTS_STARTED`, `TESTS_COMPLETED`

```json
{
  "eventId": "evt_1002",
  "schemaVersion": 1,
  "eventType": "AGENT_HEARTBEAT",
  "agentId": "agent_123",
  "timestamp": "2026-12-11T00:02:15.000Z",
  "source": "agent-worker",
  "severity": "debug",
  "message": "Worker heartbeat",
  "metadata": {
    "uptimeSeconds": 45,
    "memoryUsageMb": 142
  }
}
```

#### GitHub & Infrastructure Events
- GitHub: `REPOSITORY_CLONED`, `BRANCH_CREATED`, `CODE_CHANGES_COMMITTED`, `COMMIT_CREATED`, `PULL_REQUEST_CREATED`, `PULL_REQUEST_UPDATED`
- Infrastructure: `IMAGE_PULL_FAILED`, `POD_SCHEDULE_FAILED`, `CREDENTIAL_RETRIEVAL_FAILED`, `JOB_CREATION_FAILED`, `REPOSITORY_CLONE_FAILED`, `EXECUTION_TIMEOUT`

---

## 2. Read & Real-Time Contract: `swarmdev-app` (BFF) → `swarmdev-monitoring`

The browser frontend never connects directly to MongoDB or Redis. All reads and SSE streams flow through the BFF (`swarmdev-app`) or authenticated BFF-signed requests.

### 2.1 Authentication & Authorization Boundaries
- **Headers Required by Monitoring:**
  - `X-Service-Token: <BFF_SERVICE_TOKEN>` (or `Authorization: Bearer <BFF_SERVICE_TOKEN>`)
  - `X-User-Id: <userId>`
  - Optional: `X-User-Role: admin | user` (defaults to `user`)
- **Responsibility Split:**
  - **BFF (`swarmdev-app`):** Validates GitHub OAuth session cookies, resolves user identity, verifies project/repository membership if applicable, and injects `X-Service-Token` + `X-User-Id`.
  - **Monitoring:** Verifies `BFF_SERVICE_TOKEN`, scopes `GET /api/v1/agents` to `userId` (unless `admin`), and enforces `session.userId === user.userId` on `GET /api/v1/agents/:agentId*` and SSE streams (`/api/v1/agents/:agentId/stream`, `/api/v1/stream`).

### 2.2 Real-Time Server-Sent Events (SSE)
- `GET /api/v1/agents/:agentId/stream` (supports `Last-Event-ID` header or `?lastEventId=...` for buffered replay)
- `GET /api/v1/stream` (all authorized events for the authenticated user)
- If a client disconnects for longer than the replay buffer window, it should query `GET /api/v1/agents/:agentId/events?after=<lastSeenTimestamp>` (MongoDB remains the source of truth).

---

## 3. Core Backend Integration (`swarmdev-core`)

- Monitoring **never** manages GitHub App installations or tokens and **never** controls Kubernetes Jobs.
- When `CORE_STATUS_SYNC_ENABLED=true`, Monitoring forwards verified lifecycle transitions (`CREATED`, `QUEUED`, `PROVISIONING`, `STARTING`, `RUNNING`, `COMPLETED`, `FAILED`, `CANCELLED`, `TIMED_OUT`) to `POST ${CORE_BACKEND_URL}/internal/v1/agent-events/status` with `X-Service-Token: <CORE_MONITORING_SERVICE_TOKEN>`.
- For standalone local development, `CORE_STATUS_SYNC_ENABLED` defaults to `false`.

---

## 4. Security Evolution Roadmap

1. **Current (Demo / VPS):** Shared service secrets (`MONITORING_SERVICE_AUTH_SECRET`, `BFF_SERVICE_TOKEN`) over private VPC/cluster network + optional `X-Agent-Id` scoping header + deep secret redaction before persistence/logging.
2. **Future Production:** Replace shared secrets with short-lived per-service JWTs or mTLS (SPIFFE/mesh) and per-execution scoped JWTs minted by `swarmdev-aol` for individual worker pods so each worker can only emit events for its own `agentId`.
