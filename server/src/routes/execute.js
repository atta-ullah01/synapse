const express = require('express');
const { asyncHandler, AppError } = require('../middleware/errorHandler');
const { createAuthMiddleware } = require('../middleware/auth');
const { createSlidingWindowLimiter } = require('../middleware/rateLimit');
const { resolveRole } = require('../repositories/roomRepo');

function createExecuteRouter({
  env,
  userRepo,
  roomRepo,
  executionRepo = null,
  redisClient = null,
  sandboxRunner,
  executeLimiter = null,
} = {}) {
  const router = express.Router();
  const { requireAuth } = createAuthMiddleware({ env, userRepo });
  const limiter =
    executeLimiter ||
    createSlidingWindowLimiter({
      redisClient,
      prefix: 'synapse:rl:exec:',
      windowMs: 60_000,
      maxRequests: 20,
      message: 'Execution rate limit exceeded; wait before running again',
    });

  router.get('/capabilities', requireAuth, (_req, res) => {
    res.json(sandboxRunner.capabilities());
  });

  router.post(
    '/',
    requireAuth,
    limiter,
    asyncHandler(async (req, res) => {
      const { language, code, stdin, roomId } = req.body || {};

      let roomPk = null;
      if (roomId) {
        const details = await roomRepo.findRoomDetails(String(roomId).trim(), { includeFiles: false });
        if (!details) throw new AppError(404, 'ROOM_NOT_FOUND', 'Room not found');
        if (!resolveRole(details.room, details.members, req.user.id)) {
          throw new AppError(403, 'FORBIDDEN', 'You do not have access to run code in this room');
        }
        roomPk = details.room.id;
      }

      const result = await sandboxRunner.execute({ language, code, stdin });

      if (executionRepo) {
        const recorded = await executionRepo.recordExecution({
          roomPk,
          userId: req.user.id,
          language: result.language,
          driver: result.driver,
          exitCode: result.exitCode,
          timedOut: result.timedOut,
          durationMs: result.durationMs,
          stdoutBytes: Buffer.byteLength(result.run?.stdout || '', 'utf8'),
        });
        result.id = recorded.id;
        result.createdAt = recorded.created_at;
      }

      res.json(result);
    }),
  );

  return router;
}

module.exports = { createExecuteRouter };
