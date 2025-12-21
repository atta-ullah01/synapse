const jwt = require('jsonwebtoken');
const { AppError } = require('./errorHandler');

function signToken(user, env) {
  return jwt.sign(
    { id: String(user.id || user._id), username: user.username },
    env.jwtSecret,
    { expiresIn: env.jwtExpiresIn || '7d' },
  );
}

function extractBearerToken(req) {
  const header = req.headers.authorization;
  if (!header) return null;
  const parts = String(header).trim().split(/\s+/);
  if (parts.length !== 2 || parts[0].toLowerCase() !== 'bearer' || !parts[1]) {
    throw new AppError(401, 'INVALID_AUTH_HEADER', 'Authorization header must use Bearer <token>');
  }
  return parts[1];
}

function createAuthMiddleware({ env, userRepo }) {
  async function loadUserFromToken(token) {
    const decoded = jwt.verify(token, env.jwtSecret);
    const user = await userRepo.findById(decoded.id);
    if (!user) {
      throw new AppError(401, 'UNAUTHORIZED', 'User account no longer exists');
    }
    return user;
  }

  async function requireAuth(req, _res, next) {
    try {
      const token = extractBearerToken(req);
      if (!token) {
        return next(new AppError(401, 'UNAUTHORIZED', 'Authentication token is required'));
      }
      req.user = await loadUserFromToken(token);
      return next();
    } catch (err) {
      return next(err);
    }
  }

  async function optionalAuth(req, _res, next) {
    try {
      const token = extractBearerToken(req);
      if (!token) {
        req.user = null;
        return next();
      }
      req.user = await loadUserFromToken(token);
      return next();
    } catch (err) {
      return next(err);
    }
  }

  return { requireAuth, optionalAuth };
}

module.exports = { signToken, createAuthMiddleware, extractBearerToken };
