// Gemini adapter (PRD 8.2), using the v1beta generateContent REST endpoint with function calling.
//
// The provider interface in 8.2 carries tool results as `{ role: 'tool', content, toolCallId }`, so
// an adapter has to restate the matching assistant tool call when it rebuilds the request. Gemini
// names its calls, and the orchestrator reuses one adapter instance for every round of a turn, so
// this adapter keeps a small id to {name, args} map of the calls it last returned. Function
// responses are matched back by name.

import type { LLMChatInput, LLMChatResult, LLMProvider, LLMToolCall, ToolSchema } from './types'
import { postJson, withTimeout } from './util'

type GeminiPart = {
  text?: string
  thought?: boolean
  functionCall?: { name: string; args?: Record<string, unknown>; id?: string }
  functionResponse?: { name: string; response: Record<string, unknown>; id?: string }
  // Gemini 3 models sign their function calls; the part has to come back verbatim, signature
  // included, or the follow-up request is rejected ("missing a thought_signature").
  thoughtSignature?: string
}
type GeminiContent = { role: 'user' | 'model'; parts: GeminiPart[] }

export type GeminiOptions = {
  apiKey: string
  model: string
  baseUrl?: string
  timeoutMs?: number
  fetchImpl?: typeof fetch
}

const DEFAULT_BASE_URL = 'https://generativelanguage.googleapis.com/v1beta'

function declaration(tool: ToolSchema): Record<string, unknown> {
  return { name: tool.name, description: tool.description, parameters: tool.parameters }
}

/** Gemini wants a struct, so a scalar or array tool result gets wrapped under `result`. */
function asStruct(content: string): Record<string, unknown> {
  try {
    const parsed = JSON.parse(content) as unknown
    if (parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>
    }
    return { result: parsed }
  } catch {
    return { result: content }
  }
}

export class GeminiProvider implements LLMProvider {
  private readonly pending = new Map<string, { name: string; args: unknown; part: GeminiPart }>()
  private counter = 0

  constructor(private readonly options: GeminiOptions) {}

  async chat(input: LLMChatInput): Promise<LLMChatResult> {
    const body: Record<string, unknown> = {
      systemInstruction: { parts: [{ text: input.system }] },
      contents: this.toContents(input.messages)
    }
    if (input.tools && input.tools.length > 0) {
      body['tools'] = [{ functionDeclarations: input.tools.map(declaration) }]
      body['toolConfig'] = { functionCallingConfig: { mode: 'AUTO' } }
    }
    if (input.maxTokens !== undefined) {
      body['generationConfig'] = { maxOutputTokens: input.maxTokens }
    }

    const base = (this.options.baseUrl ?? DEFAULT_BASE_URL).replace(/\/$/, '')
    // The key travels in a header, never in the URL, so it cannot end up in a log line.
    const url = `${base}/models/${this.options.model}:generateContent`
    const raw = await withTimeout(
      postJson(url, body, { label: 'Gemini', fetchImpl: this.options.fetchImpl, headers: { 'x-goog-api-key': this.options.apiKey } }),
      this.options.timeoutMs ?? 20000,
      'Gemini'
    )
    return this.parse(raw)
  }

  private toContents(messages: LLMChatInput['messages']): GeminiContent[] {
    const contents: GeminiContent[] = []

    for (let index = 0; index < messages.length; index++) {
      const message = messages[index]

      if (message.role === 'tool') {
        const call = this.pending.get(message.toolCallId ?? '')
        contents.push({
          role: 'user',
          parts: [
            {
              functionResponse: {
                name: call?.name ?? 'unknown_tool',
                response: asStruct(message.content),
                ...(call?.part.functionCall?.id ? { id: call.part.functionCall.id } : {})
              }
            }
          ]
        })
        continue
      }

      const parts: GeminiPart[] = []
      if (message.content.trim() !== '') parts.push({ text: message.content })

      // Restore the functionCall parts for an assistant turn that produced tool results, so the
      // response that follows is attached to a call the model actually made.
      if (message.role === 'assistant') {
        for (let next = index + 1; next < messages.length && messages[next].role === 'tool'; next++) {
          const call = this.pending.get(messages[next].toolCallId ?? '')
          if (call) parts.push(call.part)
        }
      }

      if (parts.length > 0) {
        contents.push({ role: message.role === 'assistant' ? 'model' : 'user', parts })
      }
    }

    return contents
  }

  private parse(raw: unknown): LLMChatResult {
    const data = raw as { candidates?: { content?: { parts?: GeminiPart[] } }[] }
    const parts = data.candidates?.[0]?.content?.parts ?? []

    let text = ''
    const toolCalls: LLMToolCall[] = []
    for (const part of parts) {
      // Thought summaries are the model talking to itself, never part of the reply.
      if (typeof part.text === 'string' && part.thought !== true) text += part.text
      if (part.functionCall && typeof part.functionCall.name === 'string') {
        const id = `gemini_${++this.counter}`
        const args = part.functionCall.args ?? {}
        this.pending.set(id, { name: part.functionCall.name, args, part })
        toolCalls.push({ id, name: part.functionCall.name, args })
      }
    }

    // Nothing waiting on a tool result, so the map has done its job for this turn.
    if (toolCalls.length === 0) this.pending.clear()

    const result: LLMChatResult = {}
    if (text.trim() !== '') result.text = text.trim()
    if (toolCalls.length > 0) result.toolCalls = toolCalls
    return result
  }
}
