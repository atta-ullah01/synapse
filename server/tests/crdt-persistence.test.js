const test = require('node:test');
const assert = require('node:assert/strict');
const { WebSocket } = require('ws');
const Y = require('yjs');
const syncProtocol = require('y-protocols/sync');
const encoding = require('lib0/encoding');
const decoding = require('lib0/decoding');
const { bootTestServer } = require('./helpers/testServer');

function connectYjsClient({ wsBaseUrl, roomId, ticket }) {
  return new Promise((resolve, reject) => {
    const ydoc = new Y.Doc();
    const ws = new WebSocket(`${wsBaseUrl}/doc/${roomId}?ticket=${ticket}`);
    let settled = false;
    let initialSynced = false;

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
        const syncMsgType = syncProtocol.readSyncMessage(dec, enc, ydoc, 'remote-ws');
        if (encoding.length(enc) > 1) ws.send(encoding.toUint8Array(enc));
        if (syncMsgType === syncProtocol.messageYjsSyncStep2 && !initialSynced) {
          initialSynced = true;
          settled = true;
          resolve({ ws, ydoc, close: () => new Promise((r) => { ws.once('close', r); ws.close(); }) });
        }
      }
    });

    ws.on('error', (err) => {
      if (!settled) { settled = true; reject(err); }
    });

    ws.on('unexpected-response', (_req, res) => {
      if (!settled) { settled = true; reject(new Error(`WS rejected with status ${res.statusCode}`)); }
    });
  });
}

function waitUntil(predicate, timeoutMs = 2500) {
  const started = Date.now();
  return new Promise((resolve, reject) => {
    const tick = () => {
      if (predicate()) return resolve();
      if (Date.now() - started > timeoutMs) return reject(new Error('Condition timeout'));
      setTimeout(tick, 20);
    };
    tick();
  });
}

test('CRDT WS converges concurrent edits, blocks viewer writes, appends WAL rows, and compacts snapshots cleanly', async () => {
  const ctx = await bootTestServer();
  try {
    const owner = (
      await ctx.apiFetch('/api/auth/signup', {
        method: 'POST',
        body: { username: 'alice', email: 'alice@wal.test', password: 'password123' },
      })
    ).data;
    const editor = (
      await ctx.apiFetch('/api/auth/signup', {
        method: 'POST',
        body: { username: 'bob', email: 'bob@wal.test', password: 'password123' },
      })
    ).data;
    const viewer = (
      await ctx.apiFetch('/api/auth/signup', {
        method: 'POST',
        body: { username: 'charlie', email: 'charlie@wal.test', password: 'password123' },
      })
    ).data;

    const roomRes = await ctx.apiFetch('/api/rooms/create', {
      method: 'POST',
      token: owner.token,
      body: { name: 'wal-crdt-lab', initialLanguage: 'javascript' },
    });
    const { roomId, id: roomPk } = roomRes.data;

    await ctx.apiFetch(`/api/rooms/${roomId}/members`, {
      method: 'POST',
      token: owner.token,
      body: { identifier: 'bob', role: 'editor' },
    });
    await ctx.apiFetch(`/api/rooms/${roomId}/members`, {
      method: 'POST',
      token: owner.token,
      body: { identifier: 'charlie', role: 'viewer' },
    });

    await assert.rejects(
      () => connectYjsClient({ wsBaseUrl: ctx.wsBaseUrl, roomId, ticket: 'bad-ticket' }),
      /401/,
    );

    const tAlice = (await ctx.apiFetch('/api/auth/ws-ticket', { token: owner.token, method: 'POST', body: { roomId } })).data.ticket;
    const tBob = (await ctx.apiFetch('/api/auth/ws-ticket', { token: editor.token, method: 'POST', body: { roomId } })).data.ticket;
    const tCharlie = (await ctx.apiFetch('/api/auth/ws-ticket', { token: viewer.token, method: 'POST', body: { roomId } })).data.ticket;

    const [alice, bob, charlie] = await Promise.all([
      connectYjsClient({ wsBaseUrl: ctx.wsBaseUrl, roomId, ticket: tAlice }),
      connectYjsClient({ wsBaseUrl: ctx.wsBaseUrl, roomId, ticket: tBob }),
      connectYjsClient({ wsBaseUrl: ctx.wsBaseUrl, roomId, ticket: tCharlie }),
    ]);

    // Single-use ticket replay blocked
    await assert.rejects(
      () => connectYjsClient({ wsBaseUrl: ctx.wsBaseUrl, roomId, ticket: tAlice }),
      /401/,
    );

    const initialText = alice.ydoc.getMap('files').get('main.js').toString();
    assert.ok(initialText.includes('Hello from Synapse JS!'));

    alice.ydoc.getMap('files').get('main.js').insert(0, '// Alice header\n');
    bob.ydoc.getMap('files').get('main.js').insert(initialText.length, '\n// Bob footer');

    await waitUntil(() => {
      const aVal = alice.ydoc.getMap('files').get('main.js').toString();
      const bVal = bob.ydoc.getMap('files').get('main.js').toString();
      return aVal.includes('// Alice header') && aVal.includes('// Bob footer') && aVal === bVal;
    });

    const converged = alice.ydoc.getMap('files').get('main.js').toString();

    // Viewer write injection dropped at protocol layer
    charlie.ydoc.getMap('files').get('main.js').insert(0, 'MALICIOUS_VIEWER_EDIT\n');
    await waitUntil(() => ctx.metrics.snapshot().counters.ws_unauthorized_writes_dropped_total >= 1);
    assert.equal(alice.ydoc.getMap('files').get('main.js').toString(), converged);

    // Wait for debounced WAL append (yjs_updates grows without full snapshot rewrite)
    await waitUntil(() => ctx.metrics.snapshot().counters.yjs_wal_appends_total >= 1);
    const walRows = await ctx.db.query('SELECT seq FROM yjs_updates WHERE room_pk = $1', [roomPk]);
    assert.ok(walRows.rowCount >= 1);

    // Disconnect clients and trigger compaction -> WAL rows pruned, snapshot + workspace_files updated
    await Promise.all([alice.close(), bob.close(), charlie.close()]);
    await ctx.docManager.evictRoom(roomId, { flush: true, compact: true });
    assert.equal(ctx.docManager.getActiveDocCount(), 0);
    assert.ok(ctx.metrics.snapshot().counters.yjs_compactions_total >= 1);

    const walAfterCompact = await ctx.db.query('SELECT seq FROM yjs_updates WHERE room_pk = $1', [roomPk]);
    assert.equal(walAfterCompact.rowCount, 0);

    const fileRow = await ctx.db.query('SELECT content FROM workspace_files WHERE room_pk = $1 AND name = $2', [roomPk, 'main.js']);
    assert.equal(fileRow.rows[0].content, converged);

    // Cold reload from PostgreSQL restores identical document state
    const tAlice2 = (await ctx.apiFetch('/api/auth/ws-ticket', { token: owner.token, method: 'POST', body: { roomId } })).data.ticket;
    const aliceRejoined = await connectYjsClient({ wsBaseUrl: ctx.wsBaseUrl, roomId, ticket: tAlice2 });
    assert.equal(aliceRejoined.ydoc.getMap('files').get('main.js').toString(), converged);
    await aliceRejoined.close();
  } finally {
    await ctx.teardown();
  }
});
