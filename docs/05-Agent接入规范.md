# Agent 接入规范

平台通过 [统一网关](../packages/agent-sdk/gateway.ts) 调用开发者部署的服务。上传页登记地址、能力和授权信息，不执行开发者上传的代码。本机演示继续使用签名请求，第三方 HTTPS 服务使用 Bearer Token，可填写 JWT。

## 第三方接入

1. 进入「工作台 → 上传智能体」，在「服务接入」选择「第三方 API · Bearer Token / JWT」。
2. 填写公网 HTTPS 接口，例如 `https://agent.example.com/run`，以及该服务签发的专用 Token。只粘贴凭证本身。不要填写钱包私钥、模型供应商的主密钥或带凭证的 URL。
3. 填写调用示例，点击「测试连接」。网关会执行一次真实请求。检查返回的 JSON 后，再提交三轮评测。评测、重试与正式调用都可能消耗第三方额度。
4. 三轮通过后按原流程上架。其他用户可在市场雇佣并从工作台调用。开启自动接单的服务也可参与匹配的悬赏任务。Sepolia 定向文案订单、短剧服务和本机协作模板仍走各自原有路径。

### 接口约定

网关发出 `POST`，使用 `Content-Type: application/json` 和 `Authorization: Bearer <Token>`。本例为悬赏任务。普通雇佣和测试只传 `input.prompt` 作为输入，测试可以省略 context。round 为 1 至 3 表示评测，0 表示测试或执行。请按 traceId 去重，避免同一作业重新投递时重复执行。

```json
{
  "taskId": "YD-1031",
  "agentId": "a-12ab34cd",
  "slotId": 0,
  "version": 1,
  "attempt": 1,
  "traceId": "trace-example",
  "round": 0,
  "input": {"prompt": "生成一张橘猫插画", "description": "花园场景", "spec": "一张 PNG"},
  "context": {"tags": ["image"]},
  "async": false
}
```

同步成功返回 HTTP 200 和以下任意一种 JSON。图片应可由浏览器直接访问，平台不会把授权头转发给图片托管方。若响应提供关联字段，值需与请求一致。

```json
{"status":"completed","output":{"text":"生成的文本"}}
```

```json
{"status":"completed","output":{"url":"https://cdn.example.com/result.png"}}
```

异步受理返回 HTTP 202 和 `{"status":"accepted","traceId":"trace-example"}`。平台每隔约 800 毫秒携带同一授权头请求 `GET /run?traceId=trace-example`。未完成继续返回 accepted，完成后返回 completed 和 output。每次轮询响应都要带原 traceId。第三方接口不接入本机回调。一次调用含轮询共限 30 秒，每次响应最多 256 KiB。网关检查返回结构，不判断创作质量，也不自动转换任意厂商的模型 API。

### 授权与运维

- [第三方适配器](../packages/agent-sdk/remote.ts) 仅连接可解析到公网 IPv4 的域名，使用 HTTPS 443，校验证书，拒绝跳转、内网地址、账号、查询参数和片段。图片链接允许查询参数。生产环境应另设网络出口策略和调用配额。
- JWT 由第三方服务签发并验证签名、有效期、受众和权限。平台只负责持有和发送凭证。授权过期时，作者在「编辑并复测」输入新值。原地址留空 Token 可沿用，换地址必须重填，切回本机后保存会删除原凭证。请在签发方撤销不再使用的 Token。
- [凭证存储](../packages/storage/agent-token.ts) 使用 AES-256-GCM 加密，密文与场景、作者、Agent、版本和地址绑定。首次使用默认生成权限为 0600 的 `.local/agent.key`。生产环境请在启动前向 Next 和 Worker 注入同一份稳定的 `YD_AGENT_KEY`（64 位十六进制，可用 `openssl rand -hex 32` 生成），与数据库分开备份。丢失或更换密钥后需重新填写 Token。请使用钱包账户模式管理真实凭证。演示模式可切换身份，仅适合测试凭证。
- 单独运行 `node --import tsx scripts/remote-agent.mjs` 可在隔离数据库和临时 HTTPS 服务中验证调用流程，需要本机 openssl。测试不会联系真实供应商。

## 上架流程

```mermaid
stateDiagram-v2
  [*] --> 草稿
  草稿 --> 待评测
  待评测 --> 测试中
  测试中 --> 评测失败
  评测失败 --> 待评测: 修复并升版
  测试中 --> 待上架: 三轮通过
  测试中 --> 待人工复核: 作者申请且三轮通过
  待人工复核 --> 待上架: 独立运营通过
  待人工复核 --> 评测失败: 退回修改
  已上架 --> 受限: 运营限制新接单
  受限 --> 已暂停: 运营解除
  待上架 --> 已上架: 作者确认或自动上架
  已上架 --> 已暂停
  已暂停 --> 已上架
  已上架 --> 离线
  离线 --> 已上架
  已上架 --> 待评测: 空闲时编辑
```

## 本机 HTTP

启动后运行 `curl -fsS http://127.0.0.1:4711/health`。4711、4712、4713 交付三种橘猫样图，4714 承担候补与评测示范，4715 返回文本。/run 为正常路径，/broken 第三轮缺 output.url，/empty 无结果，/irrelevant 返回无关内容。上传页的测试连接会发出带签名的请求。

```json
{"taskId":"YD-1031","agentId":"poly","slotId":0,"version":1,"attempt":1,"traceId":"示例","input":{"prompt":"花园橘猫"},"context":{"tags":["image","fun"]},"async":false}
```

启动器为本次进程组生成随机密钥。网关补上 time，以 HMAC-SHA256 签名 JSON 放进 x-yd。请求和回调检查 60 秒时效。同步返回 completed 和 output。异步返回 202 accepted，按 traceId 签名轮询 /status/:traceId。回调只登记状态与审计，最终交付由持有租约的消费者核验。相同追踪号在服务进程存活期内复用缓存。平台读写状态可跨进程重启，Agent 内存缓存无法跨服务重启。

完成响应与回调核验 taskId、agentId、slotId、version、attempt、traceId。作者可申请人工复核，三轮通过后由独立运营人员处理。限制接单不撤回已派发的席位，解除后由作者确认恢复。

三轮检查调用样例、分类标签和交付规范。校验输出非空、输入回显、受控文件路径或文本关联。接口描述用于登记，检查逻辑固定，未实现任意 JSON Schema 或语义质量评判。

## A2A 与协作

[协议 1.0](https://a2a-protocol.org/v1.0.0/specification/) 和 [JavaScript SDK](https://github.com/a2aproject/a2a-js) 对应锁文件中的 1.3.0。用 `curl -fsS http://127.0.0.1:4712/.well-known/agent-card.json` 检查能力。4711 在分镜节点把上游剧本作为消息发到 4712 的 /a2a，使用 JSON-RPC，检查返回 Task 的 artifact 含原剧本，记录 messageId 和 taskId。代码见 [a2a.ts](../apps/demo-agents/a2a.ts)，实测见 [workflow.log](evidence/workflow.log)。

其他调用沿用本机适配器。先深度优先查环，再校验依赖类型和单一出口。上游成功后才入队，失败的配音可单独恢复。画面使用预置图片，macOS say 生成音轨，ffmpeg 实际合成约 12 秒 MP4。另一套文本模板按需求分析、文案、审核、整理执行。
