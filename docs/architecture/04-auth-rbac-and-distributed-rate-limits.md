# ADR-04: Relational RBAC, Single-Use WS Tickets, and Distributed Rate Limiting

## 1. Relational Access Control (`users`, `rooms`, `room_members`)

- **No Client-Trusted User IDs:** `POST /api/rooms/create` extracts ownership strictly from verified Bearer JWT `req.user.id` (`server/src/middleware/auth.js`), completely ignoring spoofed body `userId` / `ownerId` fields.
- **Role Hierarchy (`viewer < editor < owner`):**
  - `rooms.visibility` supports `'private'`, `'link-view'`, and `'link-edit'`.
  - Explicit collaborators live in PostgreSQL junction table `room_members(room_pk, user_id, role)` with foreign keys `ON DELETE CASCADE`—preventing orphaned member IDs after user/room deletion.
  - Only `owner` may modify visibility, manage collaborators, or delete a room.
  - `editor` and `owner` may mutate files (`POST`, `DELETE`, `PUT /save` with CAS `expectedRevision`).
  - `viewer` receives read-only access cleanly across both REST and WebSocket endpoints.

## 2. Single-Use WebSocket Handshake Tickets (`GETDEL`)

Standard browser WebSocket APIs cannot send arbitrary `Authorization` headers during the `HTTP Upgrade` handshake. Embedding long-lived JWTs inside `wss://.../doc/room?ticket=<JWT>` leaks secrets into server access logs, APM traces, and browser history.

**Chosen Flow:**
1. Client sends `POST /api/auth/ws-ticket` (`Authorization: Bearer <jwt>`) with `{ roomId }`.
2. Express verifies RBAC (`resolveRoomAccess`) and creates a cryptographically random 32-byte hex ticket (`30s` TTL) stored in Redis under `synapse:wsticket:<token>` (or single-node `Map` fallback).
3. On WS upgrade (`wsServer.js`), `ticketStore.consume(ticket)` atomically pops and deletes the ticket via **Redis `GETDEL`**—ensuring multi-node stateless WebSocket verification and zero ticket reuse even under concurrent replay races.
4. On unexpected disconnects, `useCollaborativeRoom.js` transparently requests a fresh ticket before reconnecting.

## 3. Protocol-Level CRDT Write Guard

UI `readOnly` toggles in Monaco are insufficient security controls against customized WebSocket clients. Inside `DocManager.handleConnection`:
- Incoming Yjs binary messages (`MSG_SYNC = 0`) decode the protocol sub-message byte (`syncType`) **before** passing the buffer to `syncProtocol.readSyncMessage()`.
- Read synchronization (`SyncStep1 = 0`) is permitted for viewers to receive server state.
- Any mutating frame (`SyncStep2 = 1` or `Update = 2`) from a `viewer` socket is rejected prior to touching `Y.Doc` or publishing to Redis, incrementing `synapse_ws_unauthorized_writes_dropped_total`.

## 4. Distributed Atomic Redis Lua Rate Limiter

Per-process `Map` rate limiters break under multi-replica load balancing (an attacker hitting 4 replicas effectively multiplies their quota by 4x).

`server/src/middleware/rateLimit.js` executes an **atomic Redis Lua script** (`ZREMRANGEBYSCORE` + `ZCARD` + `ZADD` + `PEXPIRE`) over sliding windows shared across all backend instances (`X-RateLimit-*` & `Retry-After`), degrading gracefully to process-local sliding windows when Redis is absent.

## 5. Cursor Stylesheet XSS Neutralization

`client/src/utils/cursorStyles.js` rejects non-integer `clientId`s, validates `#RRGGBB` color strings, strips quotes/control characters/angle brackets from collaborator usernames, and injects dynamic cursor rules exclusively via `styleTag.textContent` rather than raw HTML interpolation.
