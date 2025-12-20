const fs = require('fs/promises');
const path = require('path');
const { loadEnv } = require('../config/env');
const { createDatabase } = require('./pool');

/**
 * Idempotent SQL migration runner tracked via `schema_migrations`.
 */
async function runMigrations(db, migrationsDir = path.join(__dirname, 'migrations')) {
  await db.query(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      filename TEXT PRIMARY KEY,
      applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);

  const files = (await fs.readdir(migrationsDir))
    .filter((f) => f.endsWith('.sql'))
    .sort();

  const appliedRows = (await db.query('SELECT filename FROM schema_migrations')).rows;
  const applied = new Set(appliedRows.map((r) => r.filename));

  const newlyApplied = [];
  for (const filename of files) {
    if (applied.has(filename)) continue;
    const sql = await fs.readFile(path.join(migrationsDir, filename), 'utf8');
    await db.withTransaction(async (client) => {
      await client.query(sql);
      await client.query('INSERT INTO schema_migrations (filename) VALUES ($1)', [filename]);
    });
    newlyApplied.push(filename);
  }

  return newlyApplied;
}

if (require.main === module) {
  require('dotenv').config();
  const env = loadEnv();
  const db = createDatabase(env.databaseUrl);
  db.connect()
    .then(() => runMigrations(db))
    .then((applied) => {
      console.log('[migrate] Applied:', applied.length ? applied.join(', ') : 'none (up to date)');
      return db.close();
    })
    .catch((err) => {
      console.error('[migrate] Failed:', err);
      process.exit(1);
    });
}

module.exports = { runMigrations };
