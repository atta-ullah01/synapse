const Y = require('yjs');
const { v4: uuidv4 } = require('uuid');
const { AppError } = require('../middleware/errorHandler');
const {
  LANGUAGE_CONFIG,
  SUPPORTED_LANGUAGES,
  detectLanguageFromFilename,
  isValidFileName,
} = require('../utils/languages');

const VALID_VISIBILITIES = ['private', 'link-view', 'link-edit'];

function resolveRole(roomRow, memberRows, userId) {
  if (userId) {
    const uid = String(userId);
    if (String(roomRow.owner_id) === uid) return 'owner';
    const member = (memberRows || []).find((m) => String(m.user_id) === uid);
    if (member) return member.role;
  }
  if (roomRow.visibility === 'link-edit') return 'editor';
  if (roomRow.visibility === 'link-view') return 'viewer';
  return null;
}

function formatRoomResponse(roomRow, memberRows, fileRows, role, includeContent = true) {
  return {
    _id: roomRow.id,
    id: roomRow.id,
    roomId: roomRow.room_id,
    name: roomRow.name,
    visibility: roomRow.visibility,
    ownerId: roomRow.owner_id,
    owner: {
      _id: roomRow.owner_id,
      username: roomRow.owner_username,
      email: roomRow.owner_email,
    },
    members: (memberRows || []).map((m) => ({
      userId: m.user_id,
      username: m.username,
      email: m.email,
      role: m.role,
      addedAt: m.added_at,
    })),
    collaboratorCount: 1 + (memberRows ? memberRows.length : Number(roomRow.member_count || 0)),
    role,
    revision: roomRow.revision,
    files: (fileRows || []).map((f) => ({
      name: f.name,
      language: f.language,
      ...(includeContent ? { content: f.content } : {}),
    })),
    lastActivityAt: roomRow.last_activity_at,
    createdAt: roomRow.created_at,
  };
}

function createRoomRepo(db) {
  async function createRoom({ ownerId, name, initialLanguage = 'javascript', visibility = 'private' }) {
    const cleanName = String(name || '').trim();
    if (!cleanName) {
      throw new AppError(400, 'VALIDATION_ERROR', 'Room name is required');
    }
    const lang = SUPPORTED_LANGUAGES.includes(String(initialLanguage).toLowerCase())
      ? String(initialLanguage).toLowerCase()
      : 'javascript';
    const vis = VALID_VISIBILITIES.includes(visibility) ? visibility : 'private';
    const langConfig = LANGUAGE_CONFIG[lang];
    const publicRoomId = uuidv4().slice(0, 8);

    const seedDoc = new Y.Doc();
    seedDoc.getMap('files').set(langConfig.defaultFileName, new Y.Text(langConfig.starterCode));
    const seedSnapshot = Buffer.from(Y.encodeStateAsUpdate(seedDoc));
    seedDoc.destroy();

    return db.withTransaction(async (client) => {
      const roomRes = await client.query(
        `INSERT INTO rooms (room_id, owner_id, name, visibility, revision)
         VALUES ($1, $2, $3, $4, 1)
         RETURNING *`,
        [publicRoomId, ownerId, cleanName, vis],
      );
      const room = roomRes.rows[0];

      const fileRes = await client.query(
        `INSERT INTO workspace_files (room_pk, name, language, content)
         VALUES ($1, $2, $3, $4)
         RETURNING name, language, content`,
        [room.id, langConfig.defaultFileName, langConfig.id, langConfig.starterCode],
      );

      await client.query(
        `INSERT INTO yjs_snapshots (room_pk, snapshot_blob, compacted_seq)
         VALUES ($1, $2, 0)`,
        [room.id, seedSnapshot],
      );

      const ownerRes = await client.query(
        'SELECT username, email FROM users WHERE id = $1',
        [ownerId],
      );
      room.owner_username = ownerRes.rows[0]?.username;
      room.owner_email = ownerRes.rows[0]?.email;

      return formatRoomResponse(room, [], fileRes.rows, 'owner', true);
    });
  }

  async function findRoomDetails(publicRoomId, { includeFiles = true } = {}) {
    const roomRes = await db.query(
      `SELECT r.*, u.username AS owner_username, u.email AS owner_email
       FROM rooms r
       JOIN users u ON u.id = r.owner_id
       WHERE r.room_id = $1
       LIMIT 1`,
      [publicRoomId],
    );
    if (roomRes.rows.length === 0) return null;
    const room = roomRes.rows[0];

    const membersRes = await db.query(
      `SELECT rm.user_id, rm.role, rm.added_at, u.username, u.email
       FROM room_members rm
       JOIN users u ON u.id = rm.user_id
       WHERE rm.room_pk = $1
       ORDER BY rm.added_at ASC`,
      [room.id],
    );

    const filesRes = includeFiles
      ? await db.query(
          'SELECT name, language, content FROM workspace_files WHERE room_pk = $1 ORDER BY name ASC',
          [room.id],
        )
      : { rows: [] };

    return { room, members: membersRes.rows, files: filesRes.rows };
  }

  async function listAccessibleByUser(userId) {
    const roomsRes = await db.query(
      `SELECT r.*,
              u.username AS owner_username,
              u.email AS owner_email,
              (SELECT COUNT(*)::int FROM room_members rm WHERE rm.room_pk = r.id) AS member_count,
              COALESCE((SELECT rm.role FROM room_members rm WHERE rm.room_pk = r.id AND rm.user_id = $1), CASE WHEN r.owner_id = $1 THEN 'owner' END) AS user_role
       FROM rooms r
       JOIN users u ON u.id = r.owner_id
       WHERE r.owner_id = $1
          OR EXISTS (SELECT 1 FROM room_members rm WHERE rm.room_pk = r.id AND rm.user_id = $1)
       ORDER BY r.last_activity_at DESC, r.created_at DESC`,
      [userId],
    );

    if (roomsRes.rows.length === 0) return [];
    const roomPks = roomsRes.rows.map((r) => r.id);

    const filesRes = await db.query(
      `SELECT room_pk, name, language
       FROM workspace_files
       WHERE room_pk = ANY($1::uuid[])
       ORDER BY name ASC`,
      [roomPks],
    );

    const filesByRoom = new Map();
    for (const f of filesRes.rows) {
      const list = filesByRoom.get(f.room_pk) || [];
      list.push({ name: f.name, language: f.language });
      filesByRoom.set(f.room_pk, list);
    }

    return roomsRes.rows.map((row) =>
      formatRoomResponse(row, null, filesByRoom.get(row.id) || [], row.user_role, false),
    );
  }

  async function updateSettings(publicRoomId, { name, visibility }) {
    const sets = ['last_activity_at = NOW()'];
    const params = [];

    if (name !== undefined) {
      const cleanName = String(name).trim();
      if (!cleanName) throw new AppError(400, 'VALIDATION_ERROR', 'Room name cannot be empty');
      params.push(cleanName);
      sets.push(`name = $${params.length}`);
    }
    if (visibility !== undefined) {
      if (!VALID_VISIBILITIES.includes(visibility)) {
        throw new AppError(
          400,
          'VALIDATION_ERROR',
          `Visibility must be one of: ${VALID_VISIBILITIES.join(', ')}`,
        );
      }
      params.push(visibility);
      sets.push(`visibility = $${params.length}`);
    }

    params.push(publicRoomId);
    await db.query(`UPDATE rooms SET ${sets.join(', ')} WHERE room_id = $${params.length}`, params);
    const updated = await findRoomDetails(publicRoomId, { includeFiles: false });
    return formatRoomResponse(updated.room, updated.members, updated.files, 'owner', false);
  }

  async function upsertMember(roomPk, publicRoomId, targetUserId, role) {
    const cleanRole = role === 'viewer' ? 'viewer' : 'editor';
    await db.withTransaction(async (client) => {
      await client.query(
        `INSERT INTO room_members (room_pk, user_id, role)
         VALUES ($1, $2, $3)
         ON CONFLICT (room_pk, user_id) DO UPDATE SET role = EXCLUDED.role`,
        [roomPk, targetUserId, cleanRole],
      );
      await client.query('UPDATE rooms SET last_activity_at = NOW() WHERE id = $1', [roomPk]);
    });
    const updated = await findRoomDetails(publicRoomId, { includeFiles: false });
    return formatRoomResponse(updated.room, updated.members, updated.files, 'owner', false);
  }

  async function removeMember(roomPk, publicRoomId, targetUserId) {
    const res = await db.query(
      'DELETE FROM room_members WHERE room_pk = $1 AND user_id = $2',
      [roomPk, targetUserId],
    );
    if (res.rowCount === 0) {
      throw new AppError(404, 'MEMBER_NOT_FOUND', 'Collaborator is not a member of this room');
    }
    await db.query('UPDATE rooms SET last_activity_at = NOW() WHERE id = $1', [roomPk]);
    const updated = await findRoomDetails(publicRoomId, { includeFiles: false });
    return formatRoomResponse(updated.room, updated.members, updated.files, 'owner', false);
  }

  async function deleteRoom(publicRoomId) {
    await db.query('DELETE FROM rooms WHERE room_id = $1', [publicRoomId]);
  }

  async function saveFilesWithCas(roomPk, publicRoomId, { files, expectedRevision, role }) {
    if (!Array.isArray(files) || files.length === 0) {
      throw new AppError(400, 'VALIDATION_ERROR', 'files must be a non-empty array');
    }

    const seen = new Set();
    const normalized = files.map((f) => {
      const name = String(f?.name || '').trim();
      if (!isValidFileName(name)) {
        throw new AppError(400, 'INVALID_FILENAME', `Invalid filename: "${name}"`);
      }
      if (seen.has(name)) {
        throw new AppError(400, 'DUPLICATE_FILENAME', `Duplicate filename: "${name}"`);
      }
      seen.add(name);
      const lang = SUPPORTED_LANGUAGES.includes(f?.language)
        ? f.language
        : detectLanguageFromFilename(name);
      return { name, language: lang, content: typeof f?.content === 'string' ? f.content : '' };
    });

    await db.withTransaction(async (client) => {
      let updateRes;
      if (expectedRevision !== undefined && expectedRevision !== null) {
        const rev = Number(expectedRevision);
        if (!Number.isInteger(rev) || rev < 1) {
          throw new AppError(400, 'VALIDATION_ERROR', 'expectedRevision must be a positive integer');
        }
        updateRes = await client.query(
          `UPDATE rooms SET revision = revision + 1, last_activity_at = NOW()
           WHERE id = $1 AND revision = $2 RETURNING revision`,
          [roomPk, rev],
        );
      } else {
        updateRes = await client.query(
          `UPDATE rooms SET revision = revision + 1, last_activity_at = NOW()
           WHERE id = $1 RETURNING revision`,
          [roomPk],
        );
      }

      if (updateRes.rowCount === 0) {
        throw new AppError(
          409,
          'REVISION_CONFLICT',
          'Room was updated concurrently by another collaborator; reload and retry',
        );
      }

      const keepNames = normalized.map((f) => f.name);
      await client.query(
        'DELETE FROM workspace_files WHERE room_pk = $1 AND NOT (name = ANY($2::text[]))',
        [roomPk, keepNames],
      );

      for (const f of normalized) {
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
    });

    const details = await findRoomDetails(publicRoomId, { includeFiles: true });
    return {
      ...formatRoomResponse(details.room, details.members, details.files, role, true),
      normalizedFiles: normalized,
      saved: true,
    };
  }

  async function addFile(roomPk, { name, language, content }) {
    const cleanName = String(name || '').trim();
    if (!isValidFileName(cleanName)) {
      throw new AppError(
        400,
        'INVALID_FILENAME',
        'Filename must be 1-64 characters using letters, numbers, dots, underscores, or hyphens',
      );
    }

    const detected = detectLanguageFromFilename(cleanName);
    const cleanLang = SUPPORTED_LANGUAGES.includes(language) ? language : detected;
    const cleanContent = typeof content === 'string' ? content : LANGUAGE_CONFIG[cleanLang].starterCode;

    return db.withTransaction(async (client) => {
      const dup = await client.query(
        'SELECT 1 FROM workspace_files WHERE room_pk = $1 AND name = $2',
        [roomPk, cleanName],
      );
      if (dup.rowCount > 0) {
        throw new AppError(409, 'FILE_EXISTS', `File "${cleanName}" already exists in this workspace`);
      }

      await client.query(
        `INSERT INTO workspace_files (room_pk, name, language, content)
         VALUES ($1, $2, $3, $4)`,
        [roomPk, cleanName, cleanLang, cleanContent],
      );

      const revRes = await client.query(
        'UPDATE rooms SET revision = revision + 1, last_activity_at = NOW() WHERE id = $1 RETURNING revision',
        [roomPk],
      );
      const filesRes = await client.query(
        'SELECT name, language, content FROM workspace_files WHERE room_pk = $1 ORDER BY name ASC',
        [roomPk],
      );

      return {
        file: { name: cleanName, language: cleanLang, content: cleanContent },
        revision: revRes.rows[0].revision,
        files: filesRes.rows,
      };
    });
  }

  async function deleteFile(roomPk, fileName) {
    const target = String(fileName || '').trim();
    return db.withTransaction(async (client) => {
      const countRes = await client.query(
        'SELECT name FROM workspace_files WHERE room_pk = $1 FOR UPDATE',
        [roomPk],
      );
      if (countRes.rows.length <= 1) {
        throw new AppError(400, 'LAST_FILE_PROTECTED', 'Cannot delete the last remaining file');
      }
      if (!countRes.rows.some((r) => r.name === target)) {
        throw new AppError(404, 'FILE_NOT_FOUND', `File "${target}" does not exist`);
      }

      await client.query(
        'DELETE FROM workspace_files WHERE room_pk = $1 AND name = $2',
        [roomPk, target],
      );
      const revRes = await client.query(
        'UPDATE rooms SET revision = revision + 1, last_activity_at = NOW() WHERE id = $1 RETURNING revision',
        [roomPk],
      );
      const filesRes = await client.query(
        'SELECT name, language, content FROM workspace_files WHERE room_pk = $1 ORDER BY name ASC',
        [roomPk],
      );

      return {
        deleted: target,
        revision: revRes.rows[0].revision,
        files: filesRes.rows,
      };
    });
  }

  return {
    createRoom,
    findRoomDetails,
    listAccessibleByUser,
    updateSettings,
    upsertMember,
    removeMember,
    deleteRoom,
    saveFilesWithCas,
    addFile,
    deleteFile,
    resolveRole,
    formatRoomResponse,
  };
}

module.exports = { createRoomRepo, VALID_VISIBILITIES, resolveRole, formatRoomResponse };
