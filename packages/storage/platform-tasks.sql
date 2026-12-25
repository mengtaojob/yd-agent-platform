-- 第四版迁移，供 /api/platform-escrow 持久化平台任务及单次链上结算。
BEGIN IMMEDIATE;
CREATE TABLE IF NOT EXISTS platform_chain_tasks(
  id TEXT PRIMARY KEY,
  owner TEXT NOT NULL COLLATE NOCASE REFERENCES account_wallets(address),
  author TEXT NOT NULL COLLATE NOCASE REFERENCES account_wallets(address),
  escrow TEXT NOT NULL,
  token TEXT NOT NULL,
  title TEXT NOT NULL,
  brief TEXT NOT NULL,
  -- minutes 为用户填写的交付时长，created 为毫秒时间。
  minutes INTEGER NOT NULL,
  created INTEGER NOT NULL,
  -- preparedId 为预测的发单序号，orderId 与 deadline 以 Posted 日志为准（截止为秒）。
  preparedId TEXT,
  -- 两个哈希用于重复同步去重，分别对应发单和结算。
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
