PRAGMA busy_timeout=5000;
PRAGMA journal_mode=WAL;
PRAGMA foreign_keys=ON;
CREATE TABLE IF NOT EXISTS scenes(scene TEXT PRIMARY KEY, rev INTEGER NOT NULL, body TEXT NOT NULL CHECK(json_valid(body)));
CREATE TABLE IF NOT EXISTS sessions(id TEXT PRIMARY KEY, user TEXT NOT NULL, scene TEXT NOT NULL, disconnected INTEGER DEFAULT 0);
CREATE TABLE IF NOT EXISTS commands(scope TEXT,key TEXT,hash TEXT NOT NULL,result TEXT,PRIMARY KEY(scope,key));
CREATE TABLE IF NOT EXISTS queue(scene TEXT REFERENCES scenes, key TEXT,status TEXT,due INTEGER,lease INTEGER,payload TEXT,PRIMARY KEY(scene,key));
CREATE INDEX IF NOT EXISTS ready ON queue(status,due,lease);
CREATE TABLE IF NOT EXISTS journal(scene TEXT REFERENCES scenes, seq INTEGER, source TEXT, target TEXT, coin TEXT, amount INTEGER CHECK(amount>0),payload TEXT,PRIMARY KEY(scene,seq));
CREATE INDEX IF NOT EXISTS accounts ON journal(scene,source,target,coin);
CREATE TABLE IF NOT EXISTS events(scene TEXT REFERENCES scenes, task TEXT,seq INTEGER, payload TEXT,PRIMARY KEY(scene,task,seq));
CREATE TABLE IF NOT EXISTS intents(scene TEXT PRIMARY KEY, body TEXT,created INTEGER);
CREATE TABLE IF NOT EXISTS chainlogs(chain INTEGER,contract TEXT,tx TEXT,idx INTEGER,block INTEGER,body TEXT,PRIMARY KEY(chain,contract,tx,idx));
CREATE TABLE IF NOT EXISTS workers(id TEXT PRIMARY KEY,at INTEGER);
CREATE TABLE IF NOT EXISTS presence(sid TEXT PRIMARY KEY REFERENCES sessions(id), at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS recent_presence ON presence(at);
CREATE TABLE IF NOT EXISTS wallet_challenges(
  id TEXT PRIMARY KEY, origin TEXT NOT NULL, address TEXT NOT NULL, message TEXT NOT NULL, expires INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS wallet_sessions(
  id TEXT PRIMARY KEY, origin TEXT NOT NULL, address TEXT NOT NULL, expires INTEGER NOT NULL
);
PRAGMA user_version=2;
