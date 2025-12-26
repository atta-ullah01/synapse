const express = require('express');
const cors = require('cors');
const { loadEnv } = require('./config/env');
const { requestContext, notFoundHandler, errorHandler } = require('./middleware/errorHandler');
const { createMetricsRegistry } = require('./utils/metrics');
const { createHealthRouter } = require('./routes/health');
const { createUserRepo } = require('./repositories/userRepo');
const { createRoomRepo } = require('./repositories/roomRepo');
const { createExecutionRepo } = require('./repositories/executionRepo');
const { createTicketStore } = require('./auth/ticketStore');
const { createAuthRouter } = require('./routes/auth');
const { createRoomsRouter } = require('./routes/rooms');
const { createSandboxRunner } = require('./sandbox/runner');
const { createExecuteRouter } = require('./routes/execute');

function createApp(options = {}) {
  const env = options.env || loadEnv();
  const db = options.db || null;
  const metrics = options.metrics || createMetricsRegistry();
  const ticketStore = options.ticketStore || createTicketStore({ redisClient: options.redisClient });
  const userRepo = options.userRepo || (db ? createUserRepo(db) : null);
  const roomRepo = options.roomRepo || (db ? createRoomRepo(db) : null);
  const executionRepo = options.executionRepo || (db ? createExecutionRepo(db) : null);
  const sandboxRunner = options.sandboxRunner || createSandboxRunner({ env, metrics });

  const app = express();
  app.disable('x-powered-by');
  app.use(requestContext);
  app.use(
    cors({
      origin: env.corsOrigins.includes('*') ? true : env.corsOrigins,
      credentials: false,
      exposedHeaders: ['X-Request-Id', 'Retry-After', 'X-RateLimit-Limit', 'X-RateLimit-Remaining'],
    }),
  );
  app.use(express.json({ limit: '512kb' }));

  app.use((_req, _res, next) => {
    metrics.inc('http_requests_total');
    next();
  });

  app.get('/', (_req, res) => {
    res.json({ name: 'synapse-api', status: 'running' });
  });

  app.use(
    createHealthRouter({
      metrics,
      checkPostgresReady: options.checkPostgresReady || (db ? () => db.isReady() : null),
      getSyncBusHealth: options.getSyncBusHealth,
      getPgStats: db ? () => db.stats() : null,
    }),
  );

  if (userRepo && roomRepo) {
    app.use(
      '/api/auth',
      createAuthRouter({
        env,
        userRepo,
        roomRepo,
        redisClient: options.redisClient,
        ticketStore,
        authLimiter: options.authLimiter,
      }),
    );

    app.use(
      '/api/rooms',
      createRoomsRouter({
        env,
        userRepo,
        roomRepo,
        executionRepo,
        getDocManager: options.getDocManager,
      }),
    );

    app.use(
      '/api/execute',
      createExecuteRouter({
        env,
        userRepo,
        roomRepo,
        executionRepo,
        redisClient: options.redisClient,
        sandboxRunner,
        executeLimiter: options.executeLimiter,
      }),
    );
  }

  app.use(notFoundHandler);
  app.use(errorHandler);

  return { app, env, metrics, ticketStore, userRepo, roomRepo, executionRepo, sandboxRunner };
}

module.exports = { createApp };
