import pg from "pg";
import { config } from "./config.js";

const { Pool } = pg;
export const pool = new Pool({
  connectionString: config.DATABASE_URL,
  ssl: config.DATABASE_URL.includes("localhost") ? undefined : { rejectUnauthorized: false },
  max: 10,
  idleTimeoutMillis: 30_000,
  connectionTimeoutMillis: 10_000
});

export async function initializeDatabase() {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS users (
      id BIGSERIAL PRIMARY KEY,
      email TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL,
      locale TEXT DEFAULT NULL,
      country_code TEXT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE TABLE IF NOT EXISTS twitch_accounts (
      user_id BIGINT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
      twitch_user_id TEXT NOT NULL UNIQUE,
      login TEXT,
      access_token TEXT NOT NULL,
      refresh_token TEXT NOT NULL,
      expires_at TIMESTAMPTZ NOT NULL,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE TABLE IF NOT EXISTS api_keys (
      id BIGSERIAL PRIMARY KEY,
      user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      label TEXT NOT NULL DEFAULT 'Minha API',
      key_hash TEXT NOT NULL UNIQUE,
      key_prefix TEXT NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      last_used_at TIMESTAMPTZ
    );
    CREATE TABLE IF NOT EXISTS clips (
      id BIGSERIAL PRIMARY KEY,
      user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      twitch_clip_id TEXT NOT NULL,
      edit_url TEXT,
      display_name TEXT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE INDEX IF NOT EXISTS clips_user_created_idx ON clips(user_id, created_at DESC);
    CREATE INDEX IF NOT EXISTS api_keys_user_idx ON api_keys(user_id);
  `);
  // Migrações aditivas e idempotentes. Nunca sobrescrever preferências dos usuários
  // durante a inicialização do serviço.
  await pool.query(`ALTER TABLE clips ADD COLUMN IF NOT EXISTS display_name TEXT; ALTER TABLE users ADD COLUMN IF NOT EXISTS locale TEXT DEFAULT NULL; ALTER TABLE users ADD COLUMN IF NOT EXISTS country_code TEXT; ALTER TABLE users ALTER COLUMN locale DROP NOT NULL; ALTER TABLE users ALTER COLUMN locale DROP DEFAULT; ALTER TABLE users ALTER COLUMN email DROP NOT NULL; ALTER TABLE users ALTER COLUMN password_hash DROP NOT NULL;`);
}
