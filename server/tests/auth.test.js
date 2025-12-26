const test = require('node:test');
const assert = require('node:assert/strict');
const { createClient } = require('redis');
const { bootTestServer } = require('./helpers/testServer');
const { loadEnv } = require('../src/config/env');
const { createTicketStore } = require('../src/auth/ticketStore');
const { createSlidingWindowLimiter } = require('../src/middleware/rateLimit');

test('loadEnv enforces strong JWT_SECRET in production mode', () => {
  assert.throws(() => loadEnv({ NODE_ENV: 'production', JWT_SECRET: '' }), /JWT_SECRET/);
  assert.throws(() => loadEnv({ NODE_ENV: 'production', JWT_SECRET: 'short' }), /16 characters/);
  const prodEnv = loadEnv({
    NODE_ENV: 'production',
    JWT_SECRET: 'a-very-strong-production-secret-string',
  });
  assert.equal(prodEnv.isProd, true);
});

test('PostgreSQL Auth signup, login, /me verification, and uniqueness constraints', async () => {
  const ctx = await bootTestServer();
  try {
    const signupRes = await ctx.apiFetch('/api/auth/signup', {
      method: 'POST',
      body: { username: 'alice_pg', email: 'Alice@Example.com', password: 'password123' },
    });
    assert.equal(signupRes.status, 201);
    assert.equal(signupRes.data.username, 'alice_pg');
    assert.equal(signupRes.data.email, 'alice@example.com');
    assert.equal(signupRes.data.password, undefined);
    assert.equal(signupRes.data.password_hash, undefined);
    assert.ok(signupRes.data.token);

    const dupRes = await ctx.apiFetch('/api/auth/signup', {
      method: 'POST',
      body: { username: 'alice_other', email: 'alice@example.com', password: 'password123' },
    });
    assert.equal(dupRes.status, 409);

    const badLogin = await ctx.apiFetch('/api/auth/login', {
      method: 'POST',
      body: { email: 'alice@example.com', password: 'wrongpassword' },
    });
    assert.equal(badLogin.status, 401);

    const okLogin = await ctx.apiFetch('/api/auth/login', {
      method: 'POST',
      body: { email: 'alice@example.com', password: 'password123' },
    });
    assert.equal(okLogin.status, 200);
    assert.ok(okLogin.data.token);

    const unauthMe = await ctx.apiFetch('/api/auth/me');
    assert.equal(unauthMe.status, 401);

    const authMe = await ctx.apiFetch('/api/auth/me', { token: okLogin.data.token });
    assert.equal(authMe.status, 200);
    assert.equal(authMe.data.username, 'alice_pg');
  } finally {
    await ctx.teardown();
  }
});

test('Distributed Redis Lua sliding-window rate limiter shares quota atomically across instances', async () => {
  const redisClient = createClient({ url: 'redis://127.0.0.1:6379' });
  await redisClient.connect();
  const sharedKeyPrefix = `synapse:test:rl:${Date.now()}:`;

  try {
    const node1Limiter = createSlidingWindowLimiter({
      redisClient,
      prefix: sharedKeyPrefix,
      windowMs: 10000,
      maxRequests: 2,
    });
    const node2Limiter = createSlidingWindowLimiter({
      redisClient,
      prefix: sharedKeyPrefix,
      windowMs: 10000,
      maxRequests: 2,
    });

    const invoke = (limiter) =>
      new Promise((resolve) => {
        const headers = {};
        limiter(
          { ip: '10.0.0.5' },
          { setHeader: (k, v) => { headers[k] = v; } },
          (err) => resolve({ err: err || null, headers }),
        );
      });

    const r1 = await invoke(node1Limiter);
    assert.equal(r1.err, null);
    assert.equal(r1.headers['X-RateLimit-Remaining'], '1');

    // Second request hits node2 yet increments same atomic Redis ZSET
    const r2 = await invoke(node2Limiter);
    assert.equal(r2.err, null);
    assert.equal(r2.headers['X-RateLimit-Remaining'], '0');

    // Third request is rejected across replicas
    const r3 = await invoke(node1Limiter);
    assert.equal(r3.err.statusCode, 429);
    assert.equal(r3.err.code, 'RATE_LIMITED');
    assert.equal(r3.err.details.backend, 'redis-lua');
    assert.ok(Number(r3.headers['Retry-After']) >= 1);
  } finally {
    await redisClient.del(`${sharedKeyPrefix}ip:10.0.0.5`);
    await redisClient.quit();
  }
});

test('Single-use WS ticket store enforces one-time consumption in-memory and across Redis GETDEL', async () => {
  const memStore = createTicketStore({ ttlMs: 5000 });
  const { ticket: t1 } = await memStore.issue({ userId: 'u1', roomId: 'r1', role: 'editor' });
  assert.equal((await memStore.consume(t1)).roomId, 'r1');
  assert.equal(await memStore.consume(t1), null);

  const redisClient = createClient({ url: 'redis://127.0.0.1:6379' });
  await redisClient.connect();
  try {
    const redisStore = createTicketStore({ redisClient, ttlMs: 5000 });
    const { ticket: rt } = await redisStore.issue({ userId: 'u2', roomId: 'r2', role: 'owner' });
    const hits = (await Promise.all([redisStore.consume(rt), redisStore.consume(rt)])).filter(Boolean);
    assert.equal(hits.length, 1);
    assert.equal(hits[0].userId, 'u2');
  } finally {
    await redisClient.quit();
  }
});
