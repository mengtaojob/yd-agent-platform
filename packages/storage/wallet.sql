-- /api/wallet 的一次性签名挑战，expires 为毫秒时间戳。
CREATE TABLE IF NOT EXISTS wallet_challenges(
  id TEXT PRIMARY KEY, origin TEXT NOT NULL, address TEXT NOT NULL, message TEXT NOT NULL, expires INTEGER NOT NULL
);
-- Sepolia 预览会话，绑定站点来源和钱包地址。
CREATE TABLE IF NOT EXISTS wallet_sessions(
  id TEXT PRIMARY KEY, origin TEXT NOT NULL, address TEXT NOT NULL, expires INTEGER NOT NULL
);
-- 文案订单的生成租约与结果缓存，task 为订单键，started 为毫秒时间。
CREATE TABLE IF NOT EXISTS copy_deliveries(
  task TEXT PRIMARY KEY, lease TEXT NOT NULL, started INTEGER NOT NULL, result TEXT
);
