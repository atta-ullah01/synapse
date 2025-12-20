const express = require('express');
const cors = require('cors');
const { loadEnv } = require('./config/env');
const { requestContext, notFoundHandler, errorHandler } = require('./middleware/errorHandler');
const { createMetricsRegistry } = require('./utils/metrics');
const { createHealthRouter } = require('./routes/health');

function createApp(options = {}) {
  const env = options.env || loadEnv();
  const metrics = options.metrics || createMetricsRegistry();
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
      checkPostgresReady: options.checkPostgresReady,
      getSyncBusHealth: options.getSyncBusHealth,
      getPgStats: options.getPgStats,
    }),
  );

  app.use(notFoundHandler);
  app.use(errorHandler);

  return { app, env, metrics };
}

module.exports = { createApp };
