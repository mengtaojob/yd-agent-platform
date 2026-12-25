/** 把委托简报 brief 发给本机 Ollama，返回完整文案、模型名及生成 token 数。 */
export async function writeCopy(brief: string) {
  const model = 'qwen3.5:4b'
  const response = await fetch('http://127.0.0.1:11434/api/chat', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    signal: AbortSignal.timeout(90000),
    body: JSON.stringify({
      model,
      stream: false,
      think: false,
      options: { num_predict: 384, num_ctx: 2048, temperature: 0.6 },
      messages: [
        {
          role: 'system',
          content: '你是中文品牌文案作者。根据用户简报直接交付可发布的中文成稿，默认标题加一段80字以内正文。遵守简报的字数要求。不要解释、不要加标签、不要虚构优惠或数据。',
        },
        { role: 'user', content: brief },
      ],
    }),
  })
  if (!response.ok) throw Error('本地文案模型不可用')
  const result = await response.json()
  const text = result.message?.content?.trim()
  if (result.model !== model || !result.done || result.done_reason !== 'stop' || !text || !result.eval_count)
    throw Error('模型未生成完整文案')
  return { model, text: String(text), tokens: Number(result.eval_count) }
}
