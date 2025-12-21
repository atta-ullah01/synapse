const { randomBytes } = require('crypto');
const express = require('express');
const { AppError, asyncHandler } = require('../middleware/errorHandler');
const { signToken, createAuthMiddleware } = require('../middleware/auth');
const { resolveRoomAccess } = require('../middleware/rbac');
const { createSlidingWindowLimiter } = require('../middleware/rateLimit');

function createAuthRouter({ env, userRepo, roomRepo = null, redisClient = null, ticketStore = null, authLimiter = null } = {}) {
  const router = express.Router();
  const { requireAuth, optionalAuth } = createAuthMiddleware({ env, userRepo });
  const limiter =
    authLimiter ||
    createSlidingWindowLimiter({
      redisClient,
      prefix: 'synapse:rl:auth:',
      windowMs: 60_000,
      maxRequests: 30,
    });

  router.post(
    '/signup',
    limiter,
    asyncHandler(async (req, res) => {
      const { username, email, password } = req.body || {};
      const user = await userRepo.createUser({ username, email, password });

      res.status(201).json({
        _id: user.id,
        id: user.id,
        username: user.username,
        email: user.email,
        token: signToken(user, env),
      });
    }),
  );

  router.post(
    '/login',
    limiter,
    asyncHandler(async (req, res) => {
      const email = String(req.body?.email || '').trim().toLowerCase();
      const password = String(req.body?.password || '');
      if (!email || !password) {
        throw new AppError(400, 'VALIDATION_ERROR', 'Email and password are required');
      }

      const row = await userRepo.findByEmailWithPassword(email);
      if (!row || !(await userRepo.verifyPassword(row, password))) {
        throw new AppError(401, 'INVALID_CREDENTIALS', 'Invalid email or password');
      }

      const user = userRepo.serializeUser(row);
      res.json({
        _id: user.id,
        id: user.id,
        username: user.username,
        email: user.email,
        token: signToken(user, env),
      });
    }),
  );

  router.get(
    '/me',
    requireAuth,
    asyncHandler(async (req, res) => {
      res.json({
        _id: req.user.id,
        id: req.user.id,
        username: req.user.username,
        email: req.user.email,
      });
    }),
  );

  if (roomRepo) {
    router.post(
      '/ws-ticket',
      optionalAuth,
      resolveRoomAccess({ roomRepo, minimumRole: 'viewer', includeFiles: false }),
      asyncHandler(async (req, res) => {
        if (!ticketStore) {
          throw new AppError(500, 'SERVER_MISCONFIGURED', 'WebSocket ticket store unavailable');
        }

        const room = req.roomDetails.room;
        const guestSuffix = randomBytes(3).toString('hex');
        const userId = req.user ? String(req.user.id) : `guest:${guestSuffix}`;
        const username = req.user ? req.user.username : `Guest-${guestSuffix.slice(0, 4)}`;

        const { ticket, expiresInMs } = await ticketStore.issue({
          userId,
          username,
          roomId: room.room_id,
          roomPk: room.id,
          role: req.roomRole,
        });

        res.status(201).json({
          ticket,
          expiresInMs,
          roomId: room.room_id,
          role: req.roomRole,
          userId,
          username,
        });
      }),
    );
  }

  return router;
}

module.exports = { createAuthRouter };
