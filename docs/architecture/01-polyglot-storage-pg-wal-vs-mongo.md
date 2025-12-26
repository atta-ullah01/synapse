# ADR-01: Polyglot Storage — PostgreSQL + Append-Only Yjs WAL + Redis vs MongoDB

## 1. Why Replace MongoDB with PostgreSQL 16 + Redis 7

The original prototype picked MongoDB purely because "MERN stack" was convenient—not because its document model matched Synapse's workload.

| Data Domain | Workload Characteristics | Wrong Choice (MongoDB) | Chosen Architecture |
| :--- | :--- | :--- | :--- |
| **Users, Rooms, RBAC (`users`, `rooms`, `room_members`)** | Relational ownership, many-to-many memberships, unique constraints, cascading deletes, strict role checks | Embedded `members[]` array lacks DB-level FK enforcement and requires read-modify-write loops | **PostgreSQL (`room_members` composite PK `(room_pk, user_id)` + `ON DELETE CASCADE`)** |
| **Optimistic Version Control (`revision`)** | Concurrent save race protection (`CAS`) | Requires app-level field checks inside whole-doc updates | **PostgreSQL atomic `UPDATE rooms SET revision = revision + 1 WHERE id = $1 AND revision = $2`** (`409` on 0 rows) |
| **Execution Telemetry (`executions`)** | Time-ordered audit queries (`WHERE room_pk = $1 ORDER BY created_at DESC LIMIT 20`) | Unbounded subdocument arrays hit 16 MB BSON cap or lose atomicity | **PostgreSQL indexed relational table `executions(room_pk, created_at DESC)`** |
| **CRDT Edit Bursts** | High-frequency small incremental binary deltas during active pair programming | Rewrites entire BSON document (`yjsState` + `files[]`) on every flush (`O(doc_size)` write amplification) | **PostgreSQL Append-Only WAL (`yjs_updates`) + Transactional Snapshot Compaction (`yjs_snapshots`)** |
| **WS Tickets, Pub/Sub, Rate Quotas** | Sub-millisecond TTL expiry, cross-node broadcast, atomic increments | Disk persistence overhead & polling for ephemeral state | **Redis 7 (`GETDEL`, Pub/Sub channels, Atomic Lua `ZSET` limiters)** |

## 2. Append-Only CRDT WAL + Transactional Compaction (`crdtStore.js`)

Rewriting a full serialized snapshot (`UPDATE ... SET snapshot_blob = $1`) on every 1.5s debounce flush causes two scaling problems—even inside PostgreSQL:
1. **Write Amplification:** A 20 KB workspace edited by 10 characters forces rewriting all 20 KB instead of the ~40-byte binary CRDT delta.
2. **PostgreSQL MVCC Dead-Tuple Bloat:** Under MVCC, every `UPDATE` allocates a new heap tuple and leaves an obsolete tuple version for `VACUUM` to clean up.

**Chosen Storage Lifecycle (`server/src/collab/crdtStore.js`):**
1. **Creation (`createRoom`):** Seeds initial `Y.Doc`, stores initial binary `yjs_snapshots(room_pk, snapshot_blob, compacted_seq = 0)`, starter `workspace_files`, and `rooms` row inside one ACID transaction.
2. **Active Typing Flush (`appendDelta`):** Calls `Y.encodeStateAsUpdate(ydoc, lastFlushedStateVector)` to extract **only the incremental binary diff** (`O(delta)`) and appends an immutable row into `yjs_updates(seq BIGSERIAL, room_pk, update_blob)`.
3. **Cold Load / Hydration (`loadRoomDoc`):** Reads latest `yjs_snapshots` (`compacted_seq`) plus ordered delta rows (`WHERE room_pk = $1 AND seq > compacted_seq ORDER BY seq ASC`) and replays them sequentially into `Y.Doc`.
4. **Transactional Compaction (`compactRoom`):** When accumulated WAL deltas cross `YJS_COMPACT_OPS_THRESHOLD` (or upon idle room eviction / `SIGTERM`), executes inside `BEGIN ... COMMIT`:
   - Acquires row lock on `yjs_snapshots` (`FOR UPDATE`).
   - Records `max_seq = MAX(seq)` from `yjs_updates`.
   - Re-encodes a GC-compacted snapshot via clean `Y.Doc`, updates `yjs_snapshots(snapshot_blob, compacted_seq = max_seq)` + materialized `workspace_files`, increments `revision`, and prunes **only compacted rows (`DELETE FROM yjs_updates WHERE room_pk = $1 AND seq <= max_seq`)** so concurrent post-snapshot appends survive intact.

## 3. Future Cold-Tier Offload (Object Storage Tradeoff)

When workspaces contain large multi-megabyte repositories (`>10 MB`), keeping hot snapshots in `BYTEA` increases PG backup sizes and shared-buffer pressure. Keeping `crdtStore` behind a repository interface makes moving `snapshot_blob` to **S3 / MinIO** (`snapshot_object_key VARCHAR`) trivial while preserving PostgreSQL ACID sequencing over metadata and `compacted_seq`.
