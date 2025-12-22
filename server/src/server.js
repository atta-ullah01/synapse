require('dotenv').config();
const http = require('http');
const { loadEnv } = require('./config/env');
const { createDatabase } = require('./db/pool');
const { runMigrations } = require('./db/migrate');
const { createApp } = require('./app');
const { createMetricsRegistry } = require('./utils/metrics');
const { createTicketStore } = require('./auth/ticketStore');
const { createSyncBus } = require('./collab/syncBus');
const { createCrdtStore } = require('./collab/crdtStore');
const { DocManager } = require('./collab/docManager');
const { createCollabWsServer } = require('./collab/wsServer');

/**
 * Boot HTTP + WebSocket server with ordered PostgreSQL + Redis lifecycle:
 * flush/compact dirty Y.Docs -> close WS server -> close SyncBus -> drain Postgres Pool -> close HTTP server.
 */
async function startServer({ connectDb = true, runSchemaMigrations = true, envOverrides = {} } = {}) {
  const env = { ...loadEnv(), ...envOverrides };
  const metrics = createMetricsRegistry();
  const shutdownHooks = [];

  const db = connectDb ? createDatabase(env.databaseUrl) : null;
  if (db) {
    await db.connect();
    if (runSchemaMigrations) {
      await runMigrations(db);
    }
    shutdownHooks.push(() => db.close());
  }

  const syncBus = await createSyncBus({ redisUrl: env.redisUrl });
  shutdownHooks.unshift(() => syncBus.close());

  const redisClient = syncBus.pubClient || null;
  const ticketStore = createTicketStore({ redisClient });
  const crdtStore = db ? createCrdtStore(db) : null;

  const docManager = crdtStore
    ? new DocManager({
        crdtStore,
        syncBus,
        metrics,
        flushDebounceMs: env.yjsFlushDebounceMs,
        flushMaxWaitMs: env.yjsFlushMaxWaitMs,
        evictIdleMs: env.yjsEvictIdleMs,
        compactOpsThreshold: env.yjsCompactOpsThreshold,
      })
    : null;

  const { app, userRepo, roomRepo, executionRepo, sandboxRunner } = createApp({
    env,
    db,
    metrics,
    redisClient,
    ticketStore,
    getDocManager: () => docManager,
    getSyncBusHealth: () => syncBus.health(),
  });

  const server = http.createServer(app);
  const collabWs = docManager
    ? createCollabWsServer({
        server,
        docManager,
        ticketStore,
        metrics,
      })
    : null;

  if (collabWs) shutdownHooks.unshift(() => collabWs.close());
  if (docManager) shutdownHooks.unshift(() => docManager.shutdownAll());

  let closing = false;
  async function shutdown(signal = 'SIGTERM') {
    if (closing) return;
    closing = true;
    if (env.nodeEnv !== 'test') {
      console.log(`[server] Received ${signal}; compacting active rooms and draining connections...`);
    }

    for (const hook of shutdownHooks) {
      try {
        await hook();
      } catch (err) {
        console.error('[server] Shutdown hook failed:', err.message);
      }
    }

    await new Promise((resolve) => server.close(resolve));
  }

  return {
    app,
    env,
    db,
    metrics,
    server,
    userRepo,
    roomRepo,
    executionRepo,
    ticketStore,
    syncBus,
    crdtStore,
    docManager,
    sandboxRunner,
    collabWs,
    shutdown,
  };
}

if (require.main === module) {
  startServer()
    .then(({ server, env, shutdown }) => {
      server.listen(env.port, () => {
        console.log(`Synapse server listening on port ${env.port} (${env.nodeEnv})`);
      });
      const onSignal = (sig) => {
        shutdown(sig)
          .then(() => process.exit(0))
          .catch((err) => {
            console.error(err);
            process.exit(1);
          });
      };
      process.once('SIGINT', () => onSignal('SIGINT'));
      process.once('SIGTERM', () => onSignal('SIGTERM'));
    })
    .catch((err) => {
      console.error('Failed to start Synapse server:', err);
      process.exit(1);
    });
}

module.exports = { startServer };
