const { AppError } = require('./errorHandler');
const { resolveRole } = require('../repositories/roomRepo');

const ROLE_RANK = {
  viewer: 1,
  editor: 2,
  owner: 3,
};

/**
 * Authorize caller against PostgreSQL room RBAC (owner, room_members row, or link policy).
 */
function resolveRoomAccess({ roomRepo, minimumRole = 'viewer', roomIdParam = 'roomId', includeFiles = true } = {}) {
  const requiredRank = ROLE_RANK[minimumRole] || 1;

  return async (req, _res, next) => {
    try {
      const publicRoomId = String(req.params?.[roomIdParam] || req.body?.roomId || '').trim();
      if (!publicRoomId) {
        return next(new AppError(400, 'VALIDATION_ERROR', 'roomId is required'));
      }

      const details = await roomRepo.findRoomDetails(publicRoomId, { includeFiles });
      if (!details) {
        return next(new AppError(404, 'ROOM_NOT_FOUND', 'Room not found'));
      }

      const role = resolveRole(details.room, details.members, req.user?.id || null);
      if (!role) {
        if (!req.user) {
          return next(new AppError(401, 'UNAUTHORIZED', 'Authentication is required to access this room'));
        }
        return next(new AppError(403, 'FORBIDDEN', 'You do not have access to this room'));
      }

      if ((ROLE_RANK[role] || 0) < requiredRank) {
        return next(
          new AppError(403, 'FORBIDDEN', `Insufficient permissions: requires ${minimumRole} role`),
        );
      }

      req.roomDetails = details;
      req.roomRole = role;
      return next();
    } catch (err) {
      return next(err);
    }
  };
}

module.exports = { resolveRoomAccess, ROLE_RANK };
