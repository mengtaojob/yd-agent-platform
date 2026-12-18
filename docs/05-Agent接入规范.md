# Agent 接入规范

GWT 沿用课堂原词，未扩写含义。平台统一入口为 [gateway.ts](../packages/agent-sdk/gateway.ts)。登记时可填服务、并发、价格、示例与接口描述，实际请求限受控本机端点，禁止任意代码上传执行。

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
