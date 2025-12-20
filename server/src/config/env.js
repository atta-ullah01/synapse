const DEV_FALLBACK_SECRET = 'synapse-dev-only-insecure-secret-key';
const DEFAULT_DATABASE_URL = 'postgresql://synapse:synapse@127.0.0.1:5432/synapse';

let warnedDevSecret = false;

function parsePositiveInt(value, fallback, name) {
  if (value === undefined || value === null || value === '') return fallback;
  const parsed = Number.parseInt(String(value), 10);
  if (!Number.isFinite(parsed) || parsed <= 0) {
    throw new Error(`Invalid environment configuration: ${name} must be a positive integer`);
  }
  return parsed;
}

/**
 * Parse and validate runtime environment configuration.
 * Enforces strong secrets in production mode.
 */
function loadEnv(raw = process.env) {
  const nodeEnv = raw.NODE_ENV || 'development';
  const isProd = nodeEnv === 'production';

  let jwtSecret = raw.JWT_SECRET ? String(raw.JWT_SECRET).trim() : '';
  if (!jwtSecret) {
    if (isProd) {
      throw new Error('FATAL: JWT_SECRET must be explicitly configured in production');
    }
    if (!warnedDevSecret && nodeEnv !== 'test') {
      console.warn('[env] JWT_SECRET not set; using non-production development secret');
      warnedDevSecret = true;
    }
    jwtSecret = DEV_FALLBACK_SECRET;
  } else if (isProd && (jwtSecret.length < 16 || jwtSecret === DEV_FALLBACK_SECRET)) {
    throw new Error('FATAL: JWT_SECRET must be at least 16 characters and non-default in production');
  }

  const corsOrigins = raw.CORS_ORIGIN
    ? String(raw.CORS_ORIGIN).split(',').map((s) => s.trim()).filter(Boolean)
    : ['http://localhost:5173', 'http://127.0.0.1:5173'];

  return {
    nodeEnv,
    isProd,
    port: parsePositiveInt(raw.PORT, 5000, 'PORT'),
    databaseUrl: raw.DATABASE_URL || DEFAULT_DATABASE_URL,
    redisUrl: raw.REDIS_URL !== undefined ? String(raw.REDIS_URL).trim() : '',
    jwtSecret,
    jwtExpiresIn: raw.JWT_EXPIRES_IN || '7d',
    corsOrigins,
    sandboxDriver: (raw.SANDBOX_DRIVER || 'auto').toLowerCase(),
    dockerSandboxImage: raw.DOCKER_SANDBOX_IMAGE !== undefined ? raw.DOCKER_SANDBOX_IMAGE : 'synapse-sandbox:latest',
    sandboxTimeoutMs: parsePositiveInt(raw.SANDBOX_TIMEOUT_MS, 3000, 'SANDBOX_TIMEOUT_MS'),
    sandboxMaxConcurrent: parsePositiveInt(raw.SANDBOX_MAX_CONCURRENT, 4, 'SANDBOX_MAX_CONCURRENT'),
    sandboxMaxQueue: parsePositiveInt(raw.SANDBOX_MAX_QUEUE, 20, 'SANDBOX_MAX_QUEUE'),
    sandboxMaxOutputBytes: parsePositiveInt(raw.SANDBOX_MAX_OUTPUT_BYTES, 65536, 'SANDBOX_MAX_OUTPUT_BYTES'),
    pistonApiUrl: raw.PISTON_API_URL || 'https://emkc.org/api/v2/piston/execute',
    yjsFlushDebounceMs: parsePositiveInt(raw.YJS_FLUSH_DEBOUNCE_MS, 1500, 'YJS_FLUSH_DEBOUNCE_MS'),
    yjsFlushMaxWaitMs: parsePositiveInt(raw.YJS_FLUSH_MAX_WAIT_MS, 8000, 'YJS_FLUSH_MAX_WAIT_MS'),
    yjsEvictIdleMs: parsePositiveInt(raw.YJS_EVICT_IDLE_MS, 30000, 'YJS_EVICT_IDLE_MS'),
    yjsCompactOpsThreshold: parsePositiveInt(raw.YJS_COMPACT_OPS_THRESHOLD, 200, 'YJS_COMPACT_OPS_THRESHOLD'),
  };
}

module.exports = { loadEnv, parsePositiveInt, DEFAULT_DATABASE_URL };
