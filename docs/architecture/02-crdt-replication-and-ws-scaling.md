# ADR-02: CRDT Replication, Root Determinism, and WebSocket Scaling

## 1. Yjs CRDT vs Operational Transformation (OT) vs Socket Broadcast

| Criterion | Naive Socket Broadcast | Centralized OT | Yjs State-Based CRDT (Chosen) |
| :--- | :--- | :--- | :--- |
| Concurrent Convergence | Overwrites / diverges | Requires server transform against all in-flight ops | **Strong Eventual Consistency** (commutative, associative, idempotent updates) |
| Disconnect & Reconnect | Loses edits made offline | Complex client revision queue + ack recovery | Automatic binary state-vector diff (`SyncStep1` / `SyncStep2`) |
| Cluster Scaling | Broken across processes | Needs sequence-partitioned routing | Any node accepts updates & replicates deltas over Redis Pub/Sub |
| Memory Tradeoff | Minimal | Central history buffer | Retains deletion tombstones until GC + snapshot compaction |

**Decision:** Synapse wires `yjs`, `y-protocols/sync`, `y-protocols/awareness`, and `lib0` directly inside `DocManager` (`server/src/collab/docManager.js`) rather than delegating to opaque `y-websocket/bin/utils`, enabling DB WAL integration, protocol-level RBAC filtering, and Redis fanout.

## 2. Single Room `Y.Doc` (`Y.Map<Y.Text>`) vs One Socket per File

- **Problem in v1:** Binding each file tab (`doc.getText(fileName)`) with separate provider setup/teardown creates WebSocket churn when switching files and prevents real-time sidebar synchronization when files are created or deleted.
- **Decision:** Model each room as **one `Y.Doc`** keyed at `ydoc.getMap('files')`, holding one `Y.Text` per filename. Switching tabs only swaps the local `MonacoBinding`; adding/removing files propagates live via `filesMap.observe()`.

## 3. Canonical Root Seeding & Distributed Convergence

In a horizontally scaled WebSocket tier (`Node A` and `Node B` serving the same room concurrently), lazy `new Y.Text()` creation during first load generates different random `ydoc.clientID`s on each node. Under concurrent edits, Yjs's LWW tie-breaker on `filesMap.set('main.js', yText)` causes edits attached to the lower `clientID`'s `Y.Text` to be shadowed by the higher `clientID`.

**Fix:** `createRoom()` pre-seeds canonical `yjs_snapshots` inside the creation `BEGIN ... COMMIT` transaction. Every node hydrating that room receives identical Yjs CRDT item IDs `(clientID, clock)` deterministically before any client connects.

## 4. Handling Concurrent Hydration & Early WS Frames

When 10 clients connect simultaneously after an idle eviction, naive loading triggers 10 DB queries and race conditions. Furthermore, WebSocket clients receive HTTP `101 Switching Protocols` before async PostgreSQL queries resolve, meaning their immediate `SyncStep1` frame arrives before async listeners are attached.

Synapse solves both:
1. **Coalesced Hydration Lock (`loadingPromises` Map):** Simultaneous joins await one shared PostgreSQL hydration promise.
2. **Synchronous Early-Frame Buffer (`handleConnection`):** Registers synchronous `message`/`close` collectors **before** `await getOrLoadRoom(roomId)`, then replays buffered frames once the room document is hydrated and wired.

## 5. Multi-Node Pub/Sub Replication (`RedisSyncBus`)

`RedisSyncBus` (`server/src/collab/syncBus.js`) separates dedicated `pubClient` and `subClient` Redis connections (required by Redis RESP once a connection enters subscriber mode), tags messages with an origin `instanceId` to drop self-published frames cleanly, and maintains refcounted per-room channel subscriptions (`synapse:collab:<roomId>`).
