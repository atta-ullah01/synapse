# Synapse

**Synapse** is a real-time collaborative coding IDE built around **polyglot storage**, **deterministic CRDT replication**, **relational RBAC**, and **hardened container sandboxing**.

Instead of keeping relational permissions inside flat document arrays, rewriting whole snapshots on every keystroke, or proxying arbitrary requests to third-party execution SaaS APIs, Synapse pairs **PostgreSQL 16 (relational RBAC + Append-Only Yjs WAL + Transactional Compaction)** with **Redis 7 (Pub/Sub fanout, `GETDEL` WebSocket tickets, atomic Lua rate limiting)** and **hardened non-root Docker execution**.

![Dashboard Preview](./.screenshots/dashboard-preview.png)
![Editor Preview](./.screenshots/editor-preview.png)

---

## System Architecture

```text
  Browser Clients (React 19 + Monaco + yjs)
       │                                │
       │ HTTPS + Bearer JWT             │ WSS /doc/:roomId?ticket=<30s GETDEL>
       ▼                                ▼
┌────────────────────────────────────────────────────────┐
│           Stateless Node / Express + WS Tier           │
│  • Auth + Redis Lua Sliding-Window Rate Limiters       │
│  • Relational RBAC & CAS File APIs                     │
│  • DocManager (Viewer Frame Drop + Debounce/MaxWait)   │
│  • ExecutionQueue (maxConcurrent=4, maxQueue=20, 503)  │
└──────┬──────────────────────┬────────────────────┬─────┘
       │                      │                    │
       ▼                      ▼                    ▼
┌──────────────────┐  ┌──────────────────┐  ┌─────────────────────────────┐
│ PostgreSQL 16    │  │ Redis 7          │  │ Hardened Execution Sandbox  │
│ • users, rooms   │  │ • SyncBus Pub/Sub│  │ • Docker (uid 10001,        │
│ • room_members   │  │ • GETDEL Tickets │  │   --network=none --read-only│
│ • yjs_updates WAL│  │ • Lua ZSET Limits│  │   --cap-drop=ALL --pids=64) │
│ • yjs_snapshots  │  └──────────────────┘  │ • PGID Subprocess fallback  │
│ • executions log │                        └─────────────────────────────┘
└──────────────────┘
```

---

## Setup & Running Locally

### 1. Start PostgreSQL, Redis & Hardened Sandbox Image
```bash
# Build non-root multi-runtime sandbox container image (optional; falls back to LocalSubprocessDriver)
docker compose --profile sandbox-build build sandbox-image

# Start PostgreSQL 16 and Redis 7 infrastructure
docker compose up -d postgres redis
```

### 2. Backend (`server/`)
```bash
cd server
npm install
cp .env.example .env
npm run migrate   # applies src/db/migrations/*.sql idempotently
npm run dev
```

### 3. Frontend (`client/`)
```bash
cd client
npm install
npm run dev
```

### 4. Run Full Verification Suite
```bash
cd server && npm test && node scripts/bench.js
cd ../client && npm test && npm run lint && npm run build
```

---

## API Surface

| Domain | Endpoints | Auth / Enforcement |
| :--- | :--- | :--- |
| **Auth** | `POST /api/auth/signup`, `POST /api/auth/login`, `GET /api/auth/me` | Redis Lua Rate Limit / Bearer JWT |
| **WS Ticket** | `POST /api/auth/ws-ticket` | RBAC check + 30s single-use Redis `GETDEL` |
| **Rooms** | `POST /api/rooms/create`, `GET /api/rooms/mine`, `GET /api/rooms/:roomId` | Bearer JWT / Relational RBAC + Visibility |
| **Admin** | `PATCH /api/rooms/:roomId/settings`, `POST/DELETE /api/rooms/:roomId/members`, `DELETE /api/rooms/:roomId` | Room `owner` + `ON DELETE CASCADE` |
| **Files & Runs** | `PUT /api/rooms/:roomId/save` (`expectedRevision`), `POST/DELETE /api/rooms/:roomId/files`, `GET /api/rooms/:roomId/executions` | `editor`+ CAS writes / `viewer`+ run log |
| **Sandbox** | `POST /api/execute`, `GET /api/execute/capabilities` | Bearer JWT + Redis Lua Limit + Bounded Queue |
| **Ops & Collab** | `GET /healthz`, `GET /readyz` (PG + Redis), `GET /metrics`, `WS /doc/:roomId?ticket=...` | Health probes / Consumed WS Ticket |
