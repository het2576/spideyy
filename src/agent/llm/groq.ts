// Groq adapter (PRD 8.2), using the OpenAI compatible chat completions endpoint.
//
// Same shape problem as Gemini: the interface passes tool results without the assistant turn that
// requested them, so this adapter remembers the tool calls it returned and rebuilds the
// `assistant.tool_calls` message that OpenAI style APIs require before a `tool` message.

import type { LLMChatInput, LLMChatResult, LLMProvider, LLMToolCall, ToolSchema } from './types'
import { postJson, withTimeout } from './util'

type OpenAIToolCall = { id: string; type: 'function'; function: { name: string; arguments: string } }

type OpenAIMessage =
  | { role: 'system' | 'user'; content: string }
  | { role: 'assistant'; content: string | null; tool_calls?: OpenAIToolCall[] }
  | { role: 'tool'; tool_call_id: string; content: string }

export type GroqOptions = {
  apiKey: string
  model: string
  baseUrl?: string
  timeoutMs?: number
  fetchImpl?: typeof fetch
}

const DEFAULT_BASE_URL = 'https://api.groq.com/openai/v1'

function declaration(tool: ToolSchema): Record<string, unknown> {
  return {
    type: 'function',
    function: { name: tool.name, description: tool.description, parameters: tool.parameters }
  }
}

export class GroqProvider implements LLMProvider {
  private readonly pending = new Map<string, { name: string; args: unknown }>()

  constructor(private readonly options: GroqOptions) {}

  async chat(input: LLMChatInput): Promise<LLMChatResult> {
    const body: Record<string, unknown> = {
      model: this.options.model,
      messages: this.toMessages(input)
    }
    if (input.tools && input.tools.length > 0) {
      body['tools'] = input.tools.map(declaration)
      body['tool_choice'] = 'auto'
    }
    if (input.maxTokens !== undefined) body['max_tokens'] = input.maxTokens

    const base = (this.options.baseUrl ?? DEFAULT_BASE_URL).replace(/\/$/, '')
    const raw = await withTimeout(
      postJson(`${base}/chat/completions`, body, {
        label: 'Groq',
        headers: { authorization: `Bearer ${this.options.apiKey}` },
        fetchImpl: this.options.fetchImpl
      }),
      this.options.timeoutMs ?? 20000,
      'Groq'
    )
    return this.parse(raw)
  }

  private toMessages(input: LLMChatInput): OpenAIMessage[] {
    const out: OpenAIMessage[] = [{ role: 'system', content: input.system }]

    for (let index = 0; index < input.messages.length; index++) {
      const message = input.messages[index]

      if (message.role === 'tool') {
        out.push({ role: 'tool', tool_call_id: message.toolCallId ?? '', content: message.content })
        continue
      }

      if (message.role === 'user') {
        out.push({ role: 'user', content: message.content })
        continue
      }

      const toolCalls: OpenAIToolCall[] = []
      for (let next = index + 1; next < input.messages.length && input.messages[next].role === 'tool'; next++) {
        const id = input.messages[next].toolCallId ?? ''
        const call = this.pending.get(id)
        toolCalls.push({
          id,
          type: 'function',
          function: { name: call?.name ?? 'unknown_tool', arguments: JSON.stringify(call?.args ?? {}) }
        })
      }
      out.push({
        role: 'assistant',
        content: message.content.trim() === '' ? null : message.content,
        ...(toolCalls.length > 0 ? { tool_calls: toolCalls } : {})
      })
    }

    return out
  }

  private parse(raw: unknown): LLMChatResult {
    const data = raw as {
      choices?: { message?: { content?: string | null; tool_calls?: OpenAIToolCall[] } }[]
    }
    const message = data.choices?.[0]?.message
    const toolCalls: LLMToolCall[] = []

    for (const call of message?.tool_calls ?? []) {
      let args: unknown
      try {
        args = JSON.parse(call.function.arguments)
      } catch {
        args = {}
      }
      this.pending.set(call.id, { name: call.function.name, args })
      toolCalls.push({ id: call.id, name: call.function.name, args })
    }

    if (toolCalls.length === 0) this.pending.clear()

    const result: LLMChatResult = {}
    const content = message?.content ?? ''
    if (content.trim() !== '') result.text = content.trim()
    if (toolCalls.length > 0) result.toolCalls = toolCalls
    return result
  }
}
