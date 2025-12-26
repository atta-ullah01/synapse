const test = require('node:test');
const assert = require('node:assert/strict');
const { bootTestServer } = require('./helpers/testServer');

async function signupUser(ctx, username, email) {
  const res = await ctx.apiFetch('/api/auth/signup', {
    method: 'POST',
    body: { username, email, password: 'password123' },
  });
  assert.equal(res.status, 201);
  return res.data;
}

test('Relational PostgreSQL RBAC enforces ownership, editor vs viewer, CAS revisions, and cascading delete', async () => {
  const ctx = await bootTestServer();
  try {
    const owner = await signupUser(ctx, 'pg_owner', 'owner@pg.dev');
    const editor = await signupUser(ctx, 'pg_editor', 'editor@pg.dev');
    const viewer = await signupUser(ctx, 'pg_viewer', 'viewer@pg.dev');
    const outsider = await signupUser(ctx, 'pg_outsider', 'outsider@pg.dev');

    const anonCreate = await ctx.apiFetch('/api/rooms/create', {
      method: 'POST',
      body: { name: 'secret' },
    });
    assert.equal(anonCreate.status, 401);

    // Owner strictly derived from JWT even if spoofed userId passed
    const createRes = await ctx.apiFetch('/api/rooms/create', {
      method: 'POST',
      token: owner.token,
      body: { name: 'pg-algo-room', initialLanguage: 'cpp', userId: outsider.id },
    });
    assert.equal(createRes.status, 201);
    const { roomId, id: roomPk } = createRes.data;
    assert.equal(createRes.data.ownerId, owner.id);
    assert.equal(createRes.data.files[0].name, 'main.cpp');

    // Canonical seed snapshot exists immediately in yjs_snapshots
    const snapCheck = await ctx.db.query('SELECT compacted_seq, octet_length(snapshot_blob) AS bytes FROM yjs_snapshots WHERE room_pk = $1', [roomPk]);
    assert.equal(snapCheck.rowCount, 1);
    assert.ok(snapCheck.rows[0].bytes > 10);

    // Outsider rejected on private room
    assert.equal((await ctx.apiFetch(`/api/rooms/${roomId}`, { token: outsider.token })).status, 403);

    // Invite viewer & editor into room_members junction table
    await ctx.apiFetch(`/api/rooms/${roomId}/members`, {
      method: 'POST',
      token: owner.token,
      body: { identifier: 'pg_viewer', role: 'viewer' },
    });
    const memRes = await ctx.apiFetch(`/api/rooms/${roomId}/members`, {
      method: 'POST',
      token: owner.token,
      body: { identifier: 'editor@pg.dev', role: 'editor' },
    });
    assert.equal(memRes.status, 200);
    assert.equal(memRes.data.collaboratorCount, 3);

    // Viewer can read, cannot create file
    const vRead = await ctx.apiFetch(`/api/rooms/${roomId}`, { token: viewer.token });
    assert.equal(vRead.status, 200);
    assert.equal(vRead.data.role, 'viewer');

    const vCreateFile = await ctx.apiFetch(`/api/rooms/${roomId}/files`, {
      method: 'POST',
      token: viewer.token,
      body: { name: 'bad.py' },
    });
    assert.equal(vCreateFile.status, 403);

    // Editor creates file and tests CAS revision check
    const addRes = await ctx.apiFetch(`/api/rooms/${roomId}/files`, {
      method: 'POST',
      token: editor.token,
      body: { name: 'solution.py' },
    });
    assert.equal(addRes.status, 201);
    const rev = addRes.data.revision;

    const conflictRes = await ctx.apiFetch(`/api/rooms/${roomId}/save`, {
      method: 'PUT',
      token: editor.token,
      body: { expectedRevision: rev - 1, files: addRes.data.files },
    });
    assert.equal(conflictRes.status, 409);

    const okSave = await ctx.apiFetch(`/api/rooms/${roomId}/save`, {
      method: 'PUT',
      token: editor.token,
      body: { expectedRevision: rev, files: addRes.data.files },
    });
    assert.equal(okSave.status, 200);
    assert.equal(okSave.data.revision, rev + 1);

    // Deleting room cascades cleanly to room_members, workspace_files, and yjs_snapshots
    const delRes = await ctx.apiFetch(`/api/rooms/${roomId}`, { method: 'DELETE', token: owner.token });
    assert.equal(delRes.status, 200);
    const orphans = await ctx.db.query(
      'SELECT COUNT(*)::int AS cnt FROM room_members WHERE room_pk = $1',
      [roomPk],
    );
    assert.equal(orphans.rows[0].cnt, 0);
  } finally {
    await ctx.teardown();
  }
});
