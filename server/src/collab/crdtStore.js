const Y = require('yjs');
const { detectLanguageFromFilename } = require('../utils/languages');

/**
 * Append-Only Yjs WAL + Transactional Snapshot Compaction repository on PostgreSQL.
 *
 * Avoids rewriting multi-KB snapshots and inducing MVCC bloat on every debounce tick:
 * 1. Active flush path encodes ONLY incremental delta since `lastFlushedStateVector`
 *    and appends one small immutable row to `yjs_updates (seq BIGSERIAL)`.
 * 2. Compaction merges accumulated WAL deltas up to `max_seq` into `yjs_snapshots`,
 *    synchronizes `workspace_files`, and deletes `seq <= max_seq` inside one ACID transaction.
 */
function createCrdtStore(db) {
  async function loadRoomDoc(publicRoomId) {
    const roomRes = await db.query(
      'SELECT id FROM rooms WHERE room_id = $1 LIMIT 1',
      [publicRoomId],
    );
    if (roomRes.rowCount === 0) {
      throw new Error(`Room ${publicRoomId} not found`);
    }
    const roomPk = roomRes.rows[0].id;

    const snapRes = await db.query(
      'SELECT snapshot_blob, compacted_seq FROM yjs_snapshots WHERE room_pk = $1 LIMIT 1',
      [roomPk],
    );
    const compactedSeq = snapRes.rowCount > 0 ? String(snapRes.rows[0].compacted_seq) : '0';

    const updatesRes = await db.query(
      'SELECT seq, update_blob FROM yjs_updates WHERE room_pk = $1 AND seq > $2 ORDER BY seq ASC',
      [roomPk, compactedSeq],
    );

    const filesRes = await db.query(
      'SELECT name, language, content FROM workspace_files WHERE room_pk = $1 ORDER BY name ASC',
      [roomPk],
    );

    const ydoc = new Y.Doc();
    const fileLanguages = new Map();
    for (const f of filesRes.rows) {
      fileLanguages.set(f.name, f.language || detectLanguageFromFilename(f.name));
    }

    if (snapRes.rowCount > 0 && snapRes.rows[0].snapshot_blob) {
      Y.applyUpdate(ydoc, new Uint8Array(snapRes.rows[0].snapshot_blob), 'db-hydrate');
    }
    for (const u of updatesRes.rows) {
      Y.applyUpdate(ydoc, new Uint8Array(u.update_blob), 'db-hydrate');
    }

    const filesMap = ydoc.getMap('files');
    if (filesMap.size === 0 && filesRes.rows.length > 0) {
      ydoc.transact(() => {
        for (const f of filesRes.rows) {
          filesMap.set(f.name, new Y.Text(f.content || ''));
        }
      }, 'db-hydrate');
    }

    const lastFlushedStateVector = Y.encodeStateVector(ydoc);
    return {
      roomPk,
      ydoc,
      fileLanguages,
      lastFlushedStateVector,
      walUpdatesCount: updatesRes.rows.length,
    };
  }

  async function appendDelta(roomPk, ydoc, lastFlushedStateVector) {
    const delta = Y.encodeStateAsUpdate(ydoc, lastFlushedStateVector);
    // Empty Yjs differential update is [0, 0] (2 bytes)
    if (!delta || delta.length <= 2) {
      return { appended: false, nextStateVector: Y.encodeStateVector(ydoc), deltaBytes: 0 };
    }

    const res = await db.withTransaction(async (client) => {
      const ins = await client.query(
        'INSERT INTO yjs_updates (room_pk, update_blob) VALUES ($1, $2) RETURNING seq',
        [roomPk, Buffer.from(delta)],
      );
      await client.query('UPDATE rooms SET last_activity_at = NOW() WHERE id = $1', [roomPk]);
      return ins.rows[0];
    });

    return {
      appended: true,
      seq: res.seq,
      nextStateVector: Y.encodeStateVector(ydoc),
      deltaBytes: delta.length,
    };
  }

  async function compactRoom(roomPk, ydoc, materializedFiles) {
    const rawState = Y.encodeStateAsUpdate(ydoc);
    const compactedDoc = new Y.Doc();
    Y.applyUpdate(compactedDoc, rawState);
    const snapshotBuffer = Buffer.from(Y.encodeStateAsUpdate(compactedDoc));
    compactedDoc.destroy();

    return db.withTransaction(async (client) => {
      await client.query('SELECT room_pk FROM yjs_snapshots WHERE room_pk = $1 FOR UPDATE', [roomPk]);

      const maxRes = await client.query(
        'SELECT COALESCE(MAX(seq), 0)::bigint AS max_seq FROM yjs_updates WHERE room_pk = $1',
        [roomPk],
      );
      const maxSeq = maxRes.rows[0].max_seq;

      await client.query(
        `INSERT INTO yjs_snapshots (room_pk, snapshot_blob, compacted_seq, updated_at)
         VALUES ($1, $2, $3, NOW())
         ON CONFLICT (room_pk) DO UPDATE
           SET snapshot_blob = EXCLUDED.snapshot_blob,
               compacted_seq = GREATEST(yjs_snapshots.compacted_seq, EXCLUDED.compacted_seq),
               updated_at = NOW()`,
        [roomPk, snapshotBuffer, maxSeq],
      );

      const delRes = await client.query(
        'DELETE FROM yjs_updates WHERE room_pk = $1 AND seq <= $2',
        [roomPk, maxSeq],
      );

      if (Array.isArray(materializedFiles) && materializedFiles.length > 0) {
        const keepNames = materializedFiles.map((f) => f.name);
        await client.query(
          'DELETE FROM workspace_files WHERE room_pk = $1 AND NOT (name = ANY($2::text[]))',
          [roomPk, keepNames],
        );
        for (const f of materializedFiles) {
          await client.query(
            `INSERT INTO workspace_files (room_pk, name, language, content, updated_at)
             VALUES ($1, $2, $3, $4, NOW())
             ON CONFLICT (room_pk, name) DO UPDATE
               SET language = EXCLUDED.language,
                   content = EXCLUDED.content,
                   updated_at = NOW()`,
            [roomPk, f.name, f.language, f.content],
          );
        }
      }

      await client.query(
        'UPDATE rooms SET revision = revision + 1, last_activity_at = NOW() WHERE id = $1',
        [roomPk],
      );

      return {
        compactedSeq: maxSeq,
        deletedWalRows: delRes.rowCount,
        snapshotBytes: snapshotBuffer.length,
        nextStateVector: Y.encodeStateVector(ydoc),
      };
    });
  }

  return { loadRoomDoc, appendDelta, compactRoom };
}

module.exports = { createCrdtStore };
