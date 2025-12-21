const bcrypt = require('bcryptjs');
const { AppError } = require('../middleware/errorHandler');

function serializeUser(row) {
  if (!row) return null;
  return {
    _id: row.id,
    id: row.id,
    username: row.username,
    email: row.email,
    createdAt: row.created_at,
  };
}

function createUserRepo(db) {
  async function createUser({ username, email, password }) {
    const cleanUsername = String(username || '').trim();
    const cleanEmail = String(email || '').trim().toLowerCase();
    const rawPassword = String(password || '');

    if (!/^[a-zA-Z0-9_-]{3,30}$/.test(cleanUsername)) {
      throw new AppError(
        400,
        'VALIDATION_ERROR',
        'Username must be 3-30 characters of letters, numbers, underscores, or hyphens',
      );
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      throw new AppError(400, 'VALIDATION_ERROR', 'Please provide a valid email address');
    }
    if (rawPassword.length < 6) {
      throw new AppError(400, 'VALIDATION_ERROR', 'Password must be at least 6 characters');
    }

    const existing = await db.query(
      'SELECT username, email FROM users WHERE email = $1 OR username = $2 LIMIT 1',
      [cleanEmail, cleanUsername],
    );
    if (existing.rows.length > 0) {
      const conflictField = existing.rows[0].email === cleanEmail ? 'email' : 'username';
      throw new AppError(409, 'USER_EXISTS', `An account with that ${conflictField} already exists`);
    }

    const salt = await bcrypt.genSalt(10);
    const passwordHash = await bcrypt.hash(rawPassword, salt);

    const { rows } = await db.query(
      `INSERT INTO users (username, email, password_hash)
       VALUES ($1, $2, $3)
       RETURNING id, username, email, created_at`,
      [cleanUsername, cleanEmail, passwordHash],
    );

    return serializeUser(rows[0]);
  }

  async function findByEmailWithPassword(email) {
    const cleanEmail = String(email || '').trim().toLowerCase();
    const { rows } = await db.query(
      'SELECT id, username, email, password_hash, created_at FROM users WHERE email = $1 LIMIT 1',
      [cleanEmail],
    );
    return rows[0] || null;
  }

  async function verifyPassword(userRow, candidatePassword) {
    if (!userRow || !userRow.password_hash) return false;
    return bcrypt.compare(String(candidatePassword || ''), userRow.password_hash);
  }

  async function findById(id) {
    const { rows } = await db.query(
      'SELECT id, username, email, created_at FROM users WHERE id = $1 LIMIT 1',
      [id],
    );
    return serializeUser(rows[0]);
  }

  async function findByIdentifier(identifier) {
    const raw = String(identifier || '').trim();
    const { rows } = await db.query(
      'SELECT id, username, email, created_at FROM users WHERE email = $1 OR username = $2 LIMIT 1',
      [raw.toLowerCase(), raw],
    );
    return serializeUser(rows[0]);
  }

  return {
    createUser,
    findByEmailWithPassword,
    verifyPassword,
    findById,
    findByIdentifier,
    serializeUser,
  };
}

module.exports = { createUserRepo, serializeUser };
