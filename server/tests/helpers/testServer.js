const { Client } = require('pg');
const { startServer } = require('../../src/server');

const ADMIN_PG_URL = process.env.TEST_PG_ADMIN_URL || 'postgresql://synapse:synapse@127.0.0.1:5432/synapse';

async function bootTestServer({ sharedDbUrl = null, envOverrides = {} } = {}) {
  const uniqueSuffix = `${process.pid}_${Date.now()}_${Math.random().toString(16).slice(2, 8)}`;
  const dbName = `synapse_test_${uniqueSuffix}`;
  let databaseUrl = sharedDbUrl;
  let createdOwnDb = false;

  if (!databaseUrl) {
    const admin = new Client({ connectionString: ADMIN_PG_URL });
    await admin.connect();
    await admin.query(`CREATE DATABASE "${dbName}"`);
    await admin.end();
    const base = new URL(ADMIN_PG_URL);
    base.pathname = `/${dbName}`;
    databaseUrl = base.toString();
    createdOwnDb = true;
  }

  const instance = await startServer({
    connectDb: true,
    runSchemaMigrations: true,
    envOverrides: {
      nodeEnv: 'test',
      port: 0,
      databaseUrl,
      jwtSecret: 'synapse-test-secret-minimum-32-chars!!',
      yjsFlushDebounceMs: 120,
      yjsFlushMaxWaitMs: 400,
      yjsEvictIdleMs: 5000,
      yjsCompactOpsThreshold: 50,
      ...envOverrides,
    },
  });

  await new Promise((resolve) => {
    instance.server.listen(0, '127.0.0.1', resolve);
  });

  const addr = instance.server.address();
  const baseUrl = `http://127.0.0.1:${addr.port}`;
  const wsBaseUrl = `ws://127.0.0.1:${addr.port}`;

  async function apiFetch(pathname, { method = 'GET', token = null, body = null } = {}) {
    const headers = {};
    if (token) headers.Authorization = `Bearer ${token}`;
    if (body !== null) headers['Content-Type'] = 'application/json';

    const res = await fetch(`${baseUrl}${pathname}`, {
      method,
      headers,
      body: body !== null ? JSON.stringify(body) : undefined,
    });
    const text = await res.text();
    let json = null;
    try {
      json = JSON.parse(text);
    } catch {
      json = text;
    }
    return { status: res.status, headers: res.headers, data: json };
  }

  async function teardown({ dropDb = createdOwnDb } = {}) {
    await instance.shutdown('TEST_TEARDOWN');
    if (dropDb) {
      const targetName = new URL(databaseUrl).pathname.slice(1);
      const admin = new Client({ connectionString: ADMIN_PG_URL });
      await admin.connect();
      await admin.query(
        'SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = $1 AND pid <> pg_backend_pid()',
        [targetName],
      );
      await admin.query(`DROP DATABASE IF EXISTS "${targetName}"`);
      await admin.end();
    }
  }

  return {
    ...instance,
    databaseUrl,
    baseUrl,
    wsBaseUrl,
    apiFetch,
    teardown,
  };
}

module.exports = { bootTestServer, ADMIN_PG_URL };
