const express = require('express');
const { AppError, asyncHandler } = require('../middleware/errorHandler');
const { createAuthMiddleware } = require('../middleware/auth');
const { resolveRoomAccess } = require('../middleware/rbac');

function createRoomsRouter({ env, userRepo, roomRepo, executionRepo = null, getDocManager } = {}) {
  const router = express.Router();
  const { requireAuth, optionalAuth } = createAuthMiddleware({ env, userRepo });

  router.post(
    '/create',
    requireAuth,
    asyncHandler(async (req, res) => {
      const created = await roomRepo.createRoom({
        ownerId: req.user.id,
        name: req.body?.name,
        initialLanguage: req.body?.initialLanguage,
        visibility: req.body?.visibility,
      });
      res.status(201).json(created);
    }),
  );

  router.get(
    '/mine',
    requireAuth,
    asyncHandler(async (req, res) => {
      const rooms = await roomRepo.listAccessibleByUser(req.user.id);
      res.json(rooms);
    }),
  );

  router.get(
    '/:roomId',
    optionalAuth,
    resolveRoomAccess({ roomRepo, minimumRole: 'viewer', includeFiles: true }),
    asyncHandler(async (req, res) => {
      const { room, members, files } = req.roomDetails;
      res.json(roomRepo.formatRoomResponse(room, members, files, req.roomRole, true));
    }),
  );

  router.get(
    '/:roomId/executions',
    optionalAuth,
    resolveRoomAccess({ roomRepo, minimumRole: 'viewer', includeFiles: false }),
    asyncHandler(async (req, res) => {
      if (!executionRepo) {
        res.json([]);
        return;
      }
      const rows = await executionRepo.listRoomExecutions(req.roomDetails.room.id, 20);
      res.json(rows);
    }),
  );

  router.patch(
    '/:roomId/settings',
    requireAuth,
    resolveRoomAccess({ roomRepo, minimumRole: 'owner', includeFiles: false }),
    asyncHandler(async (req, res) => {
      const updated = await roomRepo.updateSettings(req.roomDetails.room.room_id, {
        name: req.body?.name,
        visibility: req.body?.visibility,
      });
      res.json(updated);
    }),
  );

  router.post(
    '/:roomId/members',
    requireAuth,
    resolveRoomAccess({ roomRepo, minimumRole: 'owner', includeFiles: false }),
    asyncHandler(async (req, res) => {
      const identifier = String(req.body?.identifier || '').trim();
      const role = req.body?.role === 'viewer' ? 'viewer' : 'editor';

      if (!identifier) {
        throw new AppError(400, 'VALIDATION_ERROR', 'Collaborator username or email is required');
      }

      const targetUser = await userRepo.findByIdentifier(identifier);
      if (!targetUser) {
        throw new AppError(404, 'USER_NOT_FOUND', `No user found matching "${identifier}"`);
      }

      const { room } = req.roomDetails;
      if (String(targetUser.id) === String(room.owner_id)) {
        throw new AppError(400, 'VALIDATION_ERROR', 'Room owner already has full privileges');
      }

      const updated = await roomRepo.upsertMember(room.id, room.room_id, targetUser.id, role);
      res.json(updated);
    }),
  );

  router.delete(
    '/:roomId/members/:userId',
    requireAuth,
    resolveRoomAccess({ roomRepo, minimumRole: 'owner', includeFiles: false }),
    asyncHandler(async (req, res) => {
      const { room } = req.roomDetails;
      const updated = await roomRepo.removeMember(room.id, room.room_id, req.params.userId);
      res.json(updated);
    }),
  );

  router.put(
    '/:roomId/save',
    optionalAuth,
    resolveRoomAccess({ roomRepo, minimumRole: 'editor', includeFiles: false }),
    asyncHandler(async (req, res) => {
      const { room } = req.roomDetails;
      const saved = await roomRepo.saveFilesWithCas(room.id, room.room_id, {
        files: req.body?.files,
        expectedRevision: req.body?.expectedRevision,
        role: req.roomRole,
      });

      const docManager = typeof getDocManager === 'function' ? getDocManager() : null;
      if (docManager && typeof docManager.syncReplaceFiles === 'function') {
        await docManager.syncReplaceFiles(room.room_id, saved.normalizedFiles);
      }

      delete saved.normalizedFiles;
      res.json(saved);
    }),
  );

  router.post(
    '/:roomId/files',
    optionalAuth,
    resolveRoomAccess({ roomRepo, minimumRole: 'editor', includeFiles: false }),
    asyncHandler(async (req, res) => {
      const { room } = req.roomDetails;
      const result = await roomRepo.addFile(room.id, {
        name: req.body?.name,
        language: req.body?.language,
        content: req.body?.content,
      });

      const docManager = typeof getDocManager === 'function' ? getDocManager() : null;
      if (docManager && typeof docManager.syncCreateFile === 'function') {
        await docManager.syncCreateFile(room.room_id, result.file);
      }

      res.status(201).json(result);
    }),
  );

  router.delete(
    '/:roomId/files/:fileName',
    optionalAuth,
    resolveRoomAccess({ roomRepo, minimumRole: 'editor', includeFiles: false }),
    asyncHandler(async (req, res) => {
      const { room } = req.roomDetails;
      const result = await roomRepo.deleteFile(room.id, req.params.fileName);

      const docManager = typeof getDocManager === 'function' ? getDocManager() : null;
      if (docManager && typeof docManager.syncDeleteFile === 'function') {
        await docManager.syncDeleteFile(room.room_id, req.params.fileName);
      }

      res.json(result);
    }),
  );

  router.delete(
    '/:roomId',
    requireAuth,
    resolveRoomAccess({ roomRepo, minimumRole: 'owner', includeFiles: false }),
    asyncHandler(async (req, res) => {
      const { room } = req.roomDetails;
      await roomRepo.deleteRoom(room.room_id);
      const docManager = typeof getDocManager === 'function' ? getDocManager() : null;
      if (docManager) {
        await docManager.evictRoom(room.room_id, { flush: false });
      }
      res.json({ deleted: true, roomId: room.room_id });
    }),
  );

  return router;
}

module.exports = { createRoomsRouter };
