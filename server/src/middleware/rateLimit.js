const { randomBytes } = require('crypto');

const LUA_SLIDING_WINDOW = `
local key = KEYS[1]
local now = tonumber(ARGV[1])
local windowMs = tonumber(ARGV[2])
local maxReq = tonumber(ARGV[3])
local member = ARGV[4]

redis.call('ZREMRANGEBYSCORE', key, 0, now - windowMs)
local count = redis.call('ZCARD', key)
if count >= maxReq then
  local oldest = redis.call('ZRANGE', key, 0, 0, 'WITHSCORES')
  local resetMs = windowMs
  if #oldest >= 2 then
    resetMs = math.max(1000, tonumber(oldest[2]) + windowMs - now)
  end
  return { 0, count, resetMs }
end

redis.call('ZADD', key, now, member)
redis.call('PEXPIRE', key, windowMs)
return { 1, count + 1, windowMs }
`;

/**
 * Distributed atomic sliding-window rate limiter backed by a Redis Sorted Set Lua script
 * (eliminating cross-replica quota bypass under load balancing), with clean in-memory
 * fallback when Redis is omitted.
 */
function createSlidingWindowLimiter({
  redisClient = null,
  getRedisClient = null,
  prefix = 'synapse:rl:',
  windowMs = 60_000,
  maxRequests = 30,
  keyFn = (req) => (req.user ? `u:${req.user.id}` : `ip:${req.ip || 'unknown'}`),
  message = 'Too many requests; please try again shortly',
} = {}) {
  const { AppError } = require('./errorHandler');
  const localBuckets = new Map();

  function pruneExpired(now) {
    if (localBuckets.size < 200) return;
    for (const [k, list] of localBuckets.entries()) {
      const fresh = list.filter((ts) => now - ts < windowMs);
      if (fresh.length === 0) localBuckets.delete(k);
      else localBuckets.set(k, fresh);
    }
  }

  async function middleware(req, res, next) {
    const now = Date.now();
    const rawKey = keyFn(req);
    const activeRedis = typeof getRedisClient === 'function' ? getRedisClient() : redisClient;

    try {
      if (activeRedis && activeRedis.isReady) {
        const redisKey = `${prefix}${rawKey}`;
        const member = `${now}:${randomBytes(4).toString('hex')}`;
        const result = await activeRedis.eval(LUA_SLIDING_WINDOW, {
          keys: [redisKey],
          arguments: [String(now), String(windowMs), String(maxRequests), member],
        });
        const [allowed, count, resetMs] = result.map(Number);

        res.setHeader('X-RateLimit-Limit', String(maxRequests));
        if (!allowed) {
          const retryAfterSec = Math.max(1, Math.ceil(resetMs / 1000));
          res.setHeader('Retry-After', String(retryAfterSec));
          res.setHeader('X-RateLimit-Remaining', '0');
          return next(new AppError(429, 'RATE_LIMITED', message, { retryAfterSec, backend: 'redis-lua' }));
        }

        res.setHeader('X-RateLimit-Remaining', String(Math.max(0, maxRequests - count)));
        return next();
      }
    } catch {
      // Fall back to process-local bucket on transient Redis error so availability holds
    }

    pruneExpired(now);
    const recent = (localBuckets.get(rawKey) || []).filter((ts) => now - ts < windowMs);
    if (recent.length >= maxRequests) {
      const retryAfterSec = Math.max(1, Math.ceil((recent[0] + windowMs - now) / 1000));
      res.setHeader('Retry-After', String(retryAfterSec));
      res.setHeader('X-RateLimit-Limit', String(maxRequests));
      res.setHeader('X-RateLimit-Remaining', '0');
      localBuckets.set(rawKey, recent);
      return next(new AppError(429, 'RATE_LIMITED', message, { retryAfterSec, backend: 'memory' }));
    }

    recent.push(now);
    localBuckets.set(rawKey, recent);
    res.setHeader('X-RateLimit-Limit', String(maxRequests));
    res.setHeader('X-RateLimit-Remaining', String(Math.max(0, maxRequests - recent.length)));
    return next();
  }

  middleware.clear = () => localBuckets.clear();
  return middleware;
}

module.exports = { createSlidingWindowLimiter, LUA_SLIDING_WINDOW };
