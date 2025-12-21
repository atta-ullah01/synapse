const { randomBytes } = require('crypto');

/**
 * Single-use, short-lived WebSocket handshake ticket store.
 * Atomic `GETDEL` in Redis supports stateless horizontal WebSocket servers without
 * leaking long-lived JWT credentials into WS URLs.
 */
function createTicketStore({ redisClient = null, ttlMs = 30000 } = {}) {
  const localTickets = new Map();

  function sweepExpired(now = Date.now()) {
    for (const [token, entry] of localTickets.entries()) {
      if (entry.expiresAt <= now) {
        localTickets.delete(token);
      }
    }
  }

  async function issue(payload) {
    const ticket = randomBytes(32).toString('hex');
    const record = {
      ...payload,
      issuedAt: Date.now(),
      expiresAt: Date.now() + ttlMs,
    };

    if (redisClient && redisClient.isReady) {
      await redisClient.set(`synapse:wsticket:${ticket}`, JSON.stringify(record), { PX: ttlMs });
      return { ticket, expiresInMs: ttlMs };
    }

    sweepExpired();
    localTickets.set(ticket, record);
    return { ticket, expiresInMs: ttlMs };
  }

  async function consume(ticket) {
    if (!ticket || typeof ticket !== 'string') return null;

    if (redisClient && redisClient.isReady) {
      const key = `synapse:wsticket:${ticket}`;
      let raw = null;
      if (typeof redisClient.getDel === 'function') {
        raw = await redisClient.getDel(key);
      } else {
        raw = await redisClient.get(key);
        if (raw) await redisClient.del(key);
      }
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      if (parsed.expiresAt && parsed.expiresAt <= Date.now()) return null;
      return parsed;
    }

    const entry = localTickets.get(ticket);
    if (!entry) return null;
    localTickets.delete(ticket);
    if (entry.expiresAt <= Date.now()) return null;
    return entry;
  }

  function size() {
    sweepExpired();
    return localTickets.size;
  }

  return { issue, consume, size };
}

module.exports = { createTicketStore };
