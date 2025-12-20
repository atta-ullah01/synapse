const { Pool } = require('pg');

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Create a PostgreSQL connection pool with exponential backoff verification,
 * transactional unit-of-work wrapper, and clean shutdown draining.
 */
function createDatabase(connectionString, { max = 20, idleTimeoutMillis = 30000 } = {}) {
  const pool = new Pool({
    connectionString,
    max,
    idleTimeoutMillis,
    connectionTimeoutMillis: 5000,
  });

  async function connect({ maxRetries = 6, baseDelayMs = 250, maxDelayMs = 4000, logger = console } = {}) {
    let attempt = 0;
    let lastError = null;
    while (attempt <= maxRetries) {
      try {
        await pool.query('SELECT 1');
        return pool;
      } catch (err) {
        lastError = err;
        if (attempt === maxRetries) break;
        const delay = Math.min(maxDelayMs, baseDelayMs * 2 ** attempt);
        logger.warn(`[pg] Connect attempt ${attempt + 1}/${maxRetries + 1} failed (${err.message}); retrying in ${delay}ms`);
        await sleep(delay);
        attempt += 1;
      }
    }
    throw lastError;
  }

  async function withTransaction(fn) {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const result = await fn(client);
      await client.query('COMMIT');
      return result;
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  }

  async function isReady() {
    try {
      await pool.query('SELECT 1');
      return true;
    } catch {
      return false;
    }
  }

  function stats() {
    return {
      totalCount: pool.totalCount,
      idleCount: pool.idleCount,
      waitingCount: pool.waitingCount,
    };
  }

  async function close() {
    await pool.end();
  }

  return {
    pool,
    query: (text, params) => pool.query(text, params),
    withTransaction,
    connect,
    isReady,
    stats,
    close,
  };
}

module.exports = { createDatabase };
