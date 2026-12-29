PRAGMA busy_timeout=5000;
PRAGMA journal_mode=WAL;
PRAGMA foreign_keys=ON;
-- db.save 写入场景快照，rev 为修订号，body 为完整 JSON。
CREATE TABLE IF NOT EXISTS scenes(scene TEXT PRIMARY KEY, rev INTEGER NOT NULL, body TEXT NOT NULL CHECK(json_valid(body)));
-- 演示会话绑定用户与场景，disconnected 记录演示钱包连接状态。
CREATE TABLE IF NOT EXISTS sessions(id TEXT PRIMARY KEY, user TEXT NOT NULL, scene TEXT NOT NULL, disconnected INTEGER DEFAULT 0);
-- 主 API 按 scope 和请求 key 去重，hash 绑定请求内容，result 保存可重放响应。
CREATE TABLE IF NOT EXISTS commands(scope TEXT,key TEXT,hash TEXT NOT NULL,result TEXT,PRIMARY KEY(scope,key));
-- Worker 按 due 领取作业、按 lease 接管超时租约，时间均为毫秒。
CREATE TABLE IF NOT EXISTS queue(scene TEXT REFERENCES scenes, key TEXT,status TEXT,due INTEGER,lease INTEGER,payload TEXT,PRIMARY KEY(scene,key));
CREATE INDEX IF NOT EXISTS ready ON queue(status,due,lease);
-- 每个场景按 seq 保存账本分录，amount 使用 coin 的最小单位。
CREATE TABLE IF NOT EXISTS journal(scene TEXT REFERENCES scenes, seq INTEGER, source TEXT, target TEXT, coin TEXT, amount INTEGER CHECK(amount>0),payload TEXT,PRIMARY KEY(scene,seq));
CREATE INDEX IF NOT EXISTS accounts ON journal(scene,source,target,coin);
-- 任务时间线按场景、任务及序号索引，对应领域状态中的 task.events。
CREATE TABLE IF NOT EXISTS events(scene TEXT REFERENCES scenes, task TEXT,seq INTEGER, payload TEXT,PRIMARY KEY(scene,task,seq));
-- 每场景至多保留一份待上链状态，body 是待确认的聚合快照。
CREATE TABLE IF NOT EXISTS intents(scene TEXT PRIMARY KEY, body TEXT,created INTEGER);
-- 按链、合约、交易哈希及日志下标去重，供链上回放使用。
CREATE TABLE IF NOT EXISTS chainlogs(chain INTEGER,contract TEXT,tx TEXT,idx INTEGER,block INTEGER,body TEXT,PRIMARY KEY(chain,contract,tx,idx));
-- Worker 进程心跳，at 记录最后一次心跳的毫秒时间戳。
CREATE TABLE IF NOT EXISTS workers(id TEXT PRIMARY KEY,at INTEGER);
-- 演示会话的最近在线时间，sid 对应 sessions.id。
CREATE TABLE IF NOT EXISTS presence(sid TEXT PRIMARY KEY REFERENCES sessions(id), at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS recent_presence ON presence(at);

-- 凭证独立于可序列化的业务快照，密文绑定场景、作者、版本和地址。
CREATE TABLE IF NOT EXISTS agent_credentials(scene TEXT,agent TEXT,nonce BLOB,tag BLOB,cipher BLOB,PRIMARY KEY(scene,agent));
