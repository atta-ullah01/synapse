function createExecutionRepo(db) {
  async function recordExecution({
    roomPk = null,
    userId,
    language,
    driver,
    exitCode,
    timedOut,
    durationMs,
    stdoutBytes = 0,
  }) {
    const { rows } = await db.query(
      `INSERT INTO executions (room_pk, user_id, language, driver, exit_code, timed_out, duration_ms, stdout_bytes)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
       RETURNING id, language, driver, exit_code, timed_out, duration_ms, stdout_bytes, created_at`,
      [roomPk, userId, language, driver, exitCode, Boolean(timedOut), durationMs, stdoutBytes],
    );
    return rows[0];
  }

  async function listRoomExecutions(roomPk, limit = 20) {
    const { rows } = await db.query(
      `SELECT e.id, e.language, e.driver, e.exit_code, e.timed_out, e.duration_ms, e.stdout_bytes, e.created_at,
              u.username
       FROM executions e
       JOIN users u ON u.id = e.user_id
       WHERE e.room_pk = $1
       ORDER BY e.created_at DESC
       LIMIT $2`,
      [roomPk, Math.min(50, Math.max(1, limit))],
    );
    return rows.map((r) => ({
      id: r.id,
      username: r.username,
      language: r.language,
      driver: r.driver,
      exitCode: r.exit_code,
      timedOut: r.timed_out,
      durationMs: r.duration_ms,
      stdoutBytes: r.stdout_bytes,
      createdAt: r.created_at,
    }));
  }

  return { recordExecution, listRoomExecutions };
}

module.exports = { createExecutionRepo };
