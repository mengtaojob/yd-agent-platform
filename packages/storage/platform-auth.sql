-- db.ts 在钱包账户模式应用的第三版迁移。
BEGIN IMMEDIATE;
-- 平台业务账户，与钱包地址通过 account_wallets 一对一关联。
CREATE TABLE IF NOT EXISTS platform_accounts(
  id TEXT PRIMARY KEY,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS account_wallets(
  address TEXT PRIMARY KEY COLLATE NOCASE,
  account_id TEXT NOT NULL UNIQUE REFERENCES platform_accounts(id)
);
-- /api/auth 的一次性 SIWE 挑战，绑定来源、地址、签名文本和链 ID，expires 为毫秒。
CREATE TABLE IF NOT EXISTS account_challenges(
  id TEXT PRIMARY KEY,
  origin TEXT NOT NULL,
  address TEXT NOT NULL,
  message TEXT NOT NULL,
  chain_id INTEGER NOT NULL,
  expires INTEGER NOT NULL
);
-- 登录后的会话摘要，expires 与 last_seen 均为毫秒时间戳。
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
