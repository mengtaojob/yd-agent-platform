# API 接口

入口为 [pages/api](../pages/api)。默认地址 `http://127.0.0.1:3000`。先 GET /api/state 建立 yd Cookie。使用同一 Cookie 调用 POST /api/操作名，Content-Type 设为 application/json，每次新意图生成 Idempotency-Key。业务重试用同键和相同序列化内容。服务端以场景、代际、用户、会话组合限定请求键。

```bash
# 在项目根目录的独立终端，以新会话读取并切到 ClayLab
base=http://127.0.0.1:3000
curl -fsS -c .local/session.cookie "$base/api/state" > .local/state.json
curl -fsS -b .local/session.cookie -H 'Content-Type: application/json' \
  -H "Idempotency-Key: $(uuidgen)" -d '{"who":"clay"}' "$base/api/switch" > .local/author.json
```

浏览器写请求附带 X-YD-Context（用户 ID、斜杠和场景代际），对既有任务传 expectedVersion。旧标签页与过期草稿提交将被拒绝。GET /api/state 可选 X-YD-Events，值为 `用户/场景代际/任务号/末序号/追踪号`。服务端先过滤可见任务，核验通过后仅该任务 events 省略已有前缀，eventCursor 原样返回。失配时按完整时间线处理。

成功响应包含最新授权范围内的 state，部分返回 id、message 或 url。同键异体冲突时返回 409，权限拒绝可返回 403，例如 `{"code":"YD_REJECTED","message":"无运营权限","retry":false,"trace":"…"}`。超时先看 state.confirming 和相同订单状态。probe 是只读试连，每次发起一次调用。

|操作|主要请求字段与限制|
|---|---|
|switch / scene / clock / connect|who，scene，speed 或 step，空对象切换钱包。仅 SIM 可 reset 且要求 confirm 为 true|
|probe / register / repair / publish / off|endpoint 与 sample，完整 [agentForm](../packages/domain/model.ts) 加整数 price，之后按 id 操作。publish 对已上架项执行暂停|
|moderate / restrict / policy|运营专用。复核和限制需要 id、v、reason 以及 pass 或 restrict 布尔值，评分配置提交完整参数、version 与 reason|
|hire / use|id 与最小单位 price，id 与 q。付费购买和额度使用分开|
|save|按 taskForm 将 tags 转成数组，deadline 转 UTC 毫秒，amount 转整数微单位，可选 id、draft 和小附件 file|
|authorize / revoke / lock / match / cancel|任务 id，按状态执行。已托管不允许改价。无候选演练可在等待候选时用 match 加 restore=true 恢复服务|
|yield / block / retryPay|任务 id，注入演示收益、模拟赎回失败、恢复|
|accept / feedback|id 与 choice 为有效 Agent ID，评价用 stars、satisfaction（满意、一般、不满意）与 reason|
|dispute / proof / judge / revise / recheck|开案用任务 id、choice、reason、proof。其后用案件 id 和 q、i 或 pass。i 按退款、放款、补交对应 0、1、2|
|vote / claim|一般治理 i 为赞成、反对或弃权序号。领取用奖励来源 key|
|draftFlow / validate / run / pause / resume|q、nodes、fault，暂停或继续传运行 id，局部重试另传节点 i|
|post / like / bookmark / comment / follow|q、可选 work，帖子 id，回复可附 to，关注用 to|
|join / leave / chat / mute / permit|桌号 id，离座和静音用空对象，发言加 q，访客用 to|
|profile / read / compensate|name 和 alerts，通知 id 或 all，运营传死信 key 与 reason|

GET /api/tx?hash=… 返回本机链日志索引，GET /api/video?id=… 检查运行归属。POST /api/callback 使用服务签名，禁止客户端调用内部下划线命令。完整命令样例见 [integration.ts](../scripts/integration.ts)。身份切换是本机共用的演示功能，不提供真实用户认证。
