# Architecture Decision Records (ADRs)

1. `01-polyglot-storage-pg-wal-vs-mongo.md` — Why PostgreSQL + Append-Only Yjs WAL + Transactional Compaction beats MongoDB and snapshot-rewrite blobs.
2. `02-crdt-replication-and-ws-scaling.md` — Yjs vs OT, single-doc multi-file `Y.Map`, pre-seeded deterministic roots, and Redis Pub/Sub cross-node fanout.
3. `03-execution-sandbox-and-worker-isolation.md` — Hardened Docker (`--network=none --cap-drop=ALL --pids-limit=64`) vs PGID Subprocess vs Firecracker microVM vs Piston, bounded concurrency queue, and worker isolation boundary.
4. `04-auth-rbac-and-distributed-rate-limits.md` — Relational RBAC (`owner`/`editor`/`viewer`), atomic single-use `GETDEL` WS tickets, Redis Lua sliding-window limiters, and protocol-level Yjs frame protection.
