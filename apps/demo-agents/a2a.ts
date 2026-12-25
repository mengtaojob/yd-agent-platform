import { servicePort } from '../../packages/agent-sdk/ports.mjs'
import { AgentEvent, DefaultRequestHandler, InMemoryTaskStore } from '@a2a-js/sdk/server'
import { agentCardHandler, jsonRpcHandler, UserBuilder } from '@a2a-js/sdk/server/express'
import { AGENT_CARD_PATH, Role, TaskState, AgentCard, Task, SendMessageRequest } from '@a2a-js/sdk'
import { ClientFactory } from '@a2a-js/sdk/client'
import { randomUUID } from 'node:crypto'
import type { Express } from 'express'
/** 给 Express 实例 app 挂载 Agent Card 和 /a2a，供分镜调用方发现服务。 */
export function serve(app: Express) {
  const card = AgentCard.fromJSON({
    name: 'YD Director',
    version: '1.0.0',
    description: '将剧本拆成镜头',
    supportedInterfaces: [
      {
        url: 'http://127.0.0.1:' + servicePort(4712) + '/a2a',
        protocolBinding: 'JSONRPC',
        protocolVersion: '1.0',
      },
    ],
    capabilities: {},
    defaultInputModes: ['text/plain'],
    defaultOutputModes: ['text/plain'],
    skills: [
      { id: 'storyboard', name: '导演分镜', description: '从文本剧本生成镜头清单', tags: ['video'] },
    ],
  })
  const requestHandler = new DefaultRequestHandler(card, new InMemoryTaskStore(), {
    async cancelTask() {
      throw Error('已结束')
    },
    // ctx 包含请求与任务标识，bus 发布分镜产物和完成事件。
    async execute(ctx, bus) {
      const input = ctx.userMessage.parts[0].content
      if (input?.$case !== 'text') throw Error('仅支持文本')
      const value = '全景花园 → 中景小猫 → 特写花朵 · ' + input.value
      bus.publish(
        AgentEvent.task(
          Task.fromJSON({
            id: ctx.taskId,
            contextId: ctx.contextId,
            status: { state: TaskState.TASK_STATE_COMPLETED },
            artifacts: [{ artifactId: randomUUID(), name: '分镜', parts: [{ text: value }] }],
          }),
        ),
      )
      console.log('A2A 1.0 Director', ctx.taskId, ctx.userMessage.messageId, value.slice(0, 80))
      bus.finished()
    },
  })
  app.use(
    '/' + AGENT_CARD_PATH.replace(/^\//, ''),
    agentCardHandler({ agentCardProvider: requestHandler }),
  )
  app.use('/a2a', jsonRpcHandler({ requestHandler, userBuilder: UserBuilder.noAuthentication }))
}
/** 把剧本文本 script 发给本机 A2A 分镜服务，返回分镜文字和调用追踪号。 */
export async function direct(script: string) {
  const client = await new ClientFactory().createFromUrl('http://127.0.0.1:' + servicePort(4712))
  const messageId = randomUUID(),
    result = await client.sendMessage(
      SendMessageRequest.fromJSON({
        message: { messageId, role: Role.ROLE_USER, parts: [{ text: script }] },
      }),
    )
  if (!('id' in result)) throw Error('缺少 A2A 任务')
  const part = result.artifacts?.[0].parts[0].content
  if (part?.$case !== 'text' || !part.value.includes(script)) throw Error('没有接收到剧本产物')
  return { text: part.value, trace: 'A2A 1.0 · ' + messageId + ' → ' + result.id }
}
