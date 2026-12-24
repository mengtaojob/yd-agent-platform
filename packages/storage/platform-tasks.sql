BEGIN IMMEDIATE;
CREATE TABLE IF NOT EXISTS platform_chain_tasks(
  id TEXT PRIMARY KEY,
  owner TEXT NOT NULL COLLATE NOCASE REFERENCES account_wallets(address),
  author TEXT NOT NULL COLLATE NOCASE REFERENCES account_wallets(address),
  escrow TEXT NOT NULL,
  token TEXT NOT NULL,
  title TEXT NOT NULL,
  brief TEXT NOT NULL,
  minutes INTEGER NOT NULL,
  created INTEGER NOT NULL,
  preparedId TEXT,
  postHash TEXT UNIQUE,
  settleHash TEXT UNIQUE,
  orderId TEXT,
  deadline INTEGER,
  delivery TEXT,
  result TEXT CHECK(result IN ('paid', 'refunded')),
  UNIQUE(escrow, owner, orderId)
);
CREATE INDEX IF NOT EXISTS platform_chain_tasks_owner ON platform_chain_tasks(owner,created);
CREATE INDEX IF NOT EXISTS platform_chain_tasks_author ON platform_chain_tasks(author,created);
PRAGMA user_version=4;
COMMIT;
