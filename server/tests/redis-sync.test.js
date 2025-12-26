const test = require('node:test');
const assert = require('node:assert/strict');
const { WebSocket } = require('ws');
const Y = require('yjs');
const syncProtocol = require('y-protocols/sync');
const encoding = require('lib0/encoding');
const decoding = require('lib0/decoding');
const { bootTestServer } = require('./helpers/testServer');

function connectClient(wsBaseUrl, roomId, ticket) {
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

function waitUntil(fn, timeoutMs = 3000) {
  const start = Date.now();
  return new Promise((resolve, reject) => {
    const step = () => {
      if (fn()) return resolve();
      if (Date.now() - start > timeoutMs) return reject(new Error('Redis sync timeout'));
      setTimeout(step, 20);
    };
    step();
  });
}

test('RedisSyncBus replicates CRDT updates across independent Node+Postgres+Redis instances', async () => {
  const redisUrl = 'redis://127.0.0.1:6379';
  const nodeA = await bootTestServer({ envOverrides: { redisUrl } });
  const nodeB = await bootTestServer({ sharedDbUrl: nodeA.databaseUrl, envOverrides: { redisUrl } });

  try {
    const owner = (
      await nodeA.apiFetch('/api/auth/signup', {
        method: 'POST',
        body: { username: 'redis_owner', email: 'redis@synapse.dev', password: 'password123' },
      })
    ).data;

    const roomRes = await nodeA.apiFetch('/api/rooms/create', {
      method: 'POST',
      token: owner.token,
      body: { name: 'multi-node-pg', visibility: 'link-edit' },
    });
    const { roomId } = roomRes.data;

    const ticketA = (await nodeA.apiFetch('/api/auth/ws-ticket', { method: 'POST', token: owner.token, body: { roomId } })).data.ticket;
    const ticketB = (await nodeA.apiFetch('/api/auth/ws-ticket', { method: 'POST', token: owner.token, body: { roomId } })).data.ticket;

    const clientA = await connectClient(nodeA.wsBaseUrl, roomId, ticketA);
    const clientB = await connectClient(nodeB.wsBaseUrl, roomId, ticketB);

    clientA.ydoc.getMap('files').get('main.js').insert(0, '// Cross-node Redis edit\n');
    await waitUntil(() =>
      clientB.ydoc.getMap('files').get('main.js').toString().includes('// Cross-node Redis edit'),
    );

    clientB.ydoc.getMap('files').get('main.js').insert(0, '// Reply from Node B\n');
    await waitUntil(() =>
      clientA.ydoc.getMap('files').get('main.js').toString().includes('// Reply from Node B'),
    );

    assert.equal(
      clientA.ydoc.getMap('files').get('main.js').toString(),
      clientB.ydoc.getMap('files').get('main.js').toString(),
    );

    await Promise.all([clientA.close(), clientB.close()]);
  } finally {
    await nodeB.teardown({ dropDb: false });
    await nodeA.teardown({ dropDb: true });
  }
});
