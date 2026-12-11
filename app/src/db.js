import pg from 'pg';

export function createPool(databaseUrl) {
  return new pg.Pool({ connectionString: databaseUrl, max: 10 });
}

// Creates the tables if they are missing. Safe to run on every start.
export async function migrate(pool) {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS users (
      id            BIGSERIAL PRIMARY KEY,
      email         TEXT NOT NULL UNIQUE,
      name          TEXT NOT NULL,
      password_hash TEXT NOT NULL,
      created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
    );

    CREATE TABLE IF NOT EXISTS files (
      id          UUID PRIMARY KEY,
      owner_id    BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      name        TEXT NOT NULL,
      size        BIGINT NOT NULL DEFAULT 0,
      version     INTEGER NOT NULL DEFAULT 1,
      created_at  TIMESTAMPTZ NOT NULL,
      updated_at  TIMESTAMPTZ NOT NULL,
      updated_by  BIGINT REFERENCES users(id) ON DELETE SET NULL
    );
    CREATE INDEX IF NOT EXISTS files_owner_idx ON files(owner_id, updated_at DESC);

    CREATE TABLE IF NOT EXISTS shares (
      file_id    UUID NOT NULL REFERENCES files(id) ON DELETE CASCADE,
      user_id    BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      role       TEXT NOT NULL CHECK (role IN ('viewer', 'editor')),
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      PRIMARY KEY (file_id, user_id)
    );
    CREATE INDEX IF NOT EXISTS shares_user_idx ON shares(user_id);
  `);
}

// The user's access to a file: 'owner', 'editor', 'viewer', or null.
export async function getFileAccess(pool, fileId, userId) {
  const { rows } = await pool.query(
    `SELECT f.*, u.name AS owner_name,
            CASE WHEN f.owner_id = $2 THEN 'owner' ELSE s.role END AS role
       FROM files f
       JOIN users u ON u.id = f.owner_id
  LEFT JOIN shares s ON s.file_id = f.id AND s.user_id = $2
      WHERE f.id = $1`,
    [fileId, userId],
  );
  const file = rows[0];
  if (!file || !file.role) return null;
  return file;
}

export function canWrite(role) {
  return role === 'owner' || role === 'editor';
}
