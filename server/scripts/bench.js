require('dotenv').config();
const { performance } = require('perf_hooks');
const { Client } = require('pg');
const { WebSocket } = require('ws');
const Y = require('yjs');
const syncProtocol = require('y-protocols/sync');
const encoding = require('lib0/encoding');
const decoding = require('lib0/decoding');
const { startServer } = require('../src/server');

const ADMIN_PG_URL = process.env.TEST_PG_ADMIN_URL || 'postgresql://synapse:synapse@127.0.0.1:5432/synapse';

function percentile(sorted, p) {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length));
  return Number(sorted[idx].toFixed(2));
}

function connectWs(wsBaseUrl, roomId, ticket) {
  return new Promise((resolve, reject) => {
    const ydoc = new Y.Doc();
    const ws = new WebSocket(`${wsBaseUrl}/doc/${roomId}?ticket=${ticket}`);
    let synced = false;

    ydoc.on('update', (update, origin) => {
      if (origin === 'remote-ws' || ws.readyState !== WebSocket.OPEN) return;
      const enc = encoding.createEncoder();
      encoding.writeVarUint(enc, 0);
      syncProtocol.writeUpdate(enc, update);
      ws.send(encoding.toUint8Array(enc));
    });

    ws.on('open', () => {
      const enc = encoding.createEncoder();
      encoding.writeVarUint(enc, 0);
      syncProtocol.writeSyncStep1(enc, ydoc);
      ws.send(encoding.toUint8Array(enc));
    });

    ws.on('message', (raw) => {
      const bytes = raw instanceof Uint8Array ? raw : new Uint8Array(raw);
      const dec = decoding.createDecoder(bytes);
      const enc = encoding.createEncoder();
      if (decoding.readVarUint(dec) === 0) {
        encoding.writeVarUint(enc, 0);
        const type = syncProtocol.readSyncMessage(dec, enc, ydoc, 'remote-ws');
        if (encoding.length(enc) > 1) ws.send(encoding.toUint8Array(enc));
        if (type === syncProtocol.messageYjsSyncStep2 && !synced) {
          synced = true;
          resolve({ ws, ydoc, close: () => new Promise((r) => { ws.once('close', r); ws.close(); }) });
        }
      }
    });

    ws.on('error', reject);
  });
}

async function runBenchmark() {
  const benchDb = `synapse_bench_${process.pid}`;
  const admin = new Client({ connectionString: ADMIN_PG_URL });
  await admin.connect();
  await admin.query(`CREATE DATABASE "${benchDb}"`);
  await admin.end();

  const dbUrlObj = new URL(ADMIN_PG_URL);
  dbUrlObj.pathname = `/${benchDb}`;
  const databaseUrl = dbUrlObj.toString();

  const instance = await startServer({
    connectDb: true,
    runSchemaMigrations: true,
    envOverrides: {
      nodeEnv: 'test',
      port: 0,
      databaseUrl,
      redisUrl: 'redis://127.0.0.1:6379',
      jwtSecret: 'benchmark-secret-key-at-least-32-chars!!',
      sandboxDriver: 'local',
      sandboxMaxConcurrent: 4,
      sandboxMaxQueue: 20,
    },
  });

  await new Promise((resolve) => instance.server.listen(0, '127.0.0.1', resolve));
  const port = instance.server.address().port;
  const baseUrl = `http://127.0.0.1:${port}`;
  const wsBaseUrl = `ws://127.0.0.1:${port}`;

  try {
    const signup = await fetch(`${baseUrl}/api/auth/signup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'bench', email: 'bench@synapse.dev', password: 'password123' }),
    }).then((r) => r.json());

    const room = await fetch(`${baseUrl}/api/rooms/create`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${signup.token}` },
      body: JSON.stringify({ name: 'bench-room', visibility: 'link-edit' }),
    }).then((r) => r.json());

    // 1. PostgreSQL Room Read HTTP Throughput (200 requests, concurrency 10)
    const httpLatencies = [];
    const totalHttp = 200;
    const t0 = performance.now();
    await Promise.all(
      Array.from({ length: 10 }, async () => {
        for (let i = 0; i < totalHttp / 10; i++) {
          const s = performance.now();
          const res = await fetch(`${baseUrl}/api/rooms/${room.roomId}`, {
            headers: { Authorization: `Bearer ${signup.token}` },
          });
          await res.arrayBuffer();
          httpLatencies.push(performance.now() - s);
        }
      }),
    );
    const httpElapsedMs = performance.now() - t0;
    httpLatencies.sort((a, b) => a - b);

    // 2. WebSocket Yjs Peer Propagation Latency (100 edits)
    const getTicket = () =>
      fetch(`${baseUrl}/api/auth/ws-ticket`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${signup.token}` },
        body: JSON.stringify({ roomId: room.roomId }),
      })
        .then((r) => r.json())
        .then((d) => d.ticket);

    const peerA = await connectWs(wsBaseUrl, room.roomId, await getTicket());
    const peerB = await connectWs(wsBaseUrl, room.roomId, await getTicket());

    const wsLatencies = [];
    for (let i = 0; i < 100; i++) {
      const marker = `[k${i}]`;
      const s = performance.now();
      await new Promise((resolve) => {
        const yTextB = peerB.ydoc.getMap('files').get('main.js');
        const observer = () => {
          if (yTextB.toString().includes(marker)) {
            yTextB.unobserve(observer);
            wsLatencies.push(performance.now() - s);
            resolve();
          }
        };
        yTextB.observe(observer);
        peerA.ydoc.getMap('files').get('main.js').insert(0, marker);
      });
    }
    wsLatencies.sort((a, b) => a - b);
    await Promise.all([peerA.close(), peerB.close()]);

    // 3. Sandbox concurrent runs (Local PGID & Hardened Docker compare)
    const sLocal = performance.now();
    const localRuns = await Promise.all(
      Array.from({ length: 8 }, (_, idx) =>
        fetch(`${baseUrl}/api/execute`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${signup.token}` },
          body: JSON.stringify({ roomId: room.roomId, language: 'javascript', code: `console.log(${idx} + 1);` }),
        }).then((r) => r.json()),
      ),
    );
    const localWallMs = Number((performance.now() - sLocal).toFixed(2));

    const summary = {
      httpPgRoomReads: {
        requests: totalHttp,
        rps: Math.round((totalHttp / httpElapsedMs) * 1000),
        p50Ms: percentile(httpLatencies, 50),
        p95Ms: percentile(httpLatencies, 95),
      },
      yjsPeerPropagation: {
        updates: wsLatencies.length,
        p50Ms: percentile(wsLatencies, 50),
        p95Ms: percentile(wsLatencies, 95),
      },
      sandboxConcurrencyLocal: {
        jobs: localRuns.length,
        succeeded: localRuns.filter((r) => r.exitCode === 0).length,
        wallMs: localWallMs,
      },
    };

    console.log(JSON.stringify(summary, null, 2));
  } finally {
    await instance.shutdown('BENCH_DONE');
    const cleanup = new Client({ connectionString: ADMIN_PG_URL });
    await cleanup.connect();
    await cleanup.query(
      'SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = $1 AND pid <> pg_backend_pid()',
      [benchDb],
    );
    await cleanup.query(`DROP DATABASE IF EXISTS "${benchDb}"`);
    await cleanup.end();
  }
}

runBenchmark().catch((err) => {
  console.error(err);
  process.exit(1);
});
