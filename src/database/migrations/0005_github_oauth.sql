-- GitHub OAuth support: allow provider='github' in the OAuth tables.
--
-- SQLite CHECK constraints cannot be changed with ALTER TABLE, so both
-- tables are recreated with the widened CHECK and their data copied over.
-- This keeps the single oauth_connections / oauth_states design shared
-- with Google instead of adding a separate GitHub-only table.
-- Apply only after taking a D1 backup:
--   npx wrangler d1 migrations apply discord-ai-db --remote
PRAGMA foreign_keys = OFF;

CREATE TABLE oauth_connections_new (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id TEXT NOT NULL,
  provider TEXT NOT NULL CHECK (provider IN ('google', 'microsoft', 'discord', 'github')),
  provider_subject TEXT NOT NULL,
  email TEXT,
  access_token_ciphertext TEXT NOT NULL,
  refresh_token_ciphertext TEXT,
  expires_at TEXT,
  scopes TEXT NOT NULL DEFAULT '[]',
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  UNIQUE(user_id, provider),
  FOREIGN KEY (user_id) REFERENCES users(user_id) ON DELETE CASCADE
);

INSERT INTO oauth_connections_new
  (id, user_id, provider, provider_subject, email, access_token_ciphertext,
   refresh_token_ciphertext, expires_at, scopes, created_at, updated_at)
SELECT id, user_id, provider, provider_subject, email, access_token_ciphertext,
  refresh_token_ciphertext, expires_at, scopes, created_at, updated_at
FROM oauth_connections;

DROP TABLE oauth_connections;
ALTER TABLE oauth_connections_new RENAME TO oauth_connections;

CREATE INDEX IF NOT EXISTS idx_oauth_connections_user
ON oauth_connections(user_id, provider);

CREATE TABLE oauth_states_new (
  state_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  provider TEXT NOT NULL CHECK (provider IN ('google', 'microsoft', 'discord', 'github')),
  code_verifier_ciphertext TEXT NOT NULL,
  expires_at DATETIME NOT NULL,
  consumed_at DATETIME,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (user_id) REFERENCES users(user_id) ON DELETE CASCADE
);

INSERT INTO oauth_states_new
  (state_hash, user_id, provider, code_verifier_ciphertext, expires_at, consumed_at, created_at)
SELECT state_hash, user_id, provider, code_verifier_ciphertext, expires_at, consumed_at, created_at
FROM oauth_states;

DROP TABLE oauth_states;
ALTER TABLE oauth_states_new RENAME TO oauth_states;

CREATE INDEX IF NOT EXISTS idx_oauth_states_expiry
ON oauth_states(expires_at);

PRAGMA foreign_keys = ON;
