BEGIN IMMEDIATE;
CREATE TABLE IF NOT EXISTS platform_accounts(
  id TEXT PRIMARY KEY,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS account_wallets(
  address TEXT PRIMARY KEY COLLATE NOCASE,
  account_id TEXT NOT NULL UNIQUE REFERENCES platform_accounts(id)
);
CREATE TABLE IF NOT EXISTS account_challenges(
  id TEXT PRIMARY KEY,
  origin TEXT NOT NULL,
  address TEXT NOT NULL,
  message TEXT NOT NULL,
  chain_id INTEGER NOT NULL,
  expires INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS account_sessions(
  id TEXT PRIMARY KEY,
  origin TEXT NOT NULL,
  address TEXT NOT NULL REFERENCES account_wallets(address),
  expires INTEGER NOT NULL,
  last_seen INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS account_sessions_expires ON account_sessions(expires);
PRAGMA user_version=3;
COMMIT;
