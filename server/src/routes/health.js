const express = require('express');

function createHealthRouter({ metrics, checkPostgresReady, getSyncBusHealth, getPgStats } = {}) {
  const router = express.Router();

  router.get('/healthz', (_req, res) => {
    res.json({
      status: 'ok',
      uptimeSec: Math.round(process.uptime()),
      timestamp: new Date().toISOString(),
    });
  });

  router.get('/readyz', async (_req, res) => {
    const pgReady = typeof checkPostgresReady === 'function' ? await checkPostgresReady() : false;
    const syncBus = typeof getSyncBusHealth === 'function'
      ? getSyncBusHealth()
      : { mode: 'memory', connected: true };

    res.status(pgReady ? 200 : 503).json({
      status: pgReady ? 'ready' : 'degraded',
      dependencies: {
        postgres: pgReady ? 'up' : 'down',
        syncBus,
      },
    });
  });

  router.get('/metrics', (_req, res) => {
    if (metrics && typeof getPgStats === 'function') {
      const stats = getPgStats();
      if (stats) {
        metrics.set('pg_pool_total', stats.totalCount || 0);
        metrics.set('pg_pool_idle', stats.idleCount || 0);
      }
    }
    res.setHeader('Content-Type', 'text/plain; version=0.0.4; charset=utf-8');
    res.send(metrics ? metrics.toPrometheusText() : '');
  });

  return router;
}

module.exports = { createHealthRouter };
