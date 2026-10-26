import { describe, expect, it } from 'vitest'
import { GeminiProvider } from '../../src/agent/llm/gemini'
import { GroqProvider } from '../../src/agent/llm/groq'
import { buildToolSchemas } from '../../src/agent/llm/schema'
import { LLMError, postJson } from '../../src/agent/llm/util'

type Captured = { url: string; body: Record<string, unknown>; headers: Record<string, string> }

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' }
  })
}

function capturingFetch(
  captured: Captured[],
  reply: (call: number) => { body: unknown; status?: number }
): typeof fetch {
  const handler = async (input: unknown, init?: { body?: unknown; headers?: unknown }): Promise<Response> => {
    captured.push({
      url: String(input),
      body: init?.body === undefined ? {} : (JSON.parse(String(init.body)) as Record<string, unknown>),
      headers: (init?.headers ?? {}) as Record<string, string>
    })
    const next = reply(captured.length - 1)
    return jsonResponse(next.body, next.status ?? 200)
  }
  return handler as unknown as typeof fetch
}

describe('buildToolSchemas', () => {
  it('covers all 26 tools (the 25 from PRD 8.3 plus set_item_minutes) with clean JSON Schema parameters', () => {
    const tools = buildToolSchemas()
    expect(tools).toHaveLength(26)

    for (const tool of tools) {
      expect(tool.parameters['type']).toBe('object')
      const serialized = JSON.stringify(tool.parameters)
      expect(serialized).not.toContain('$schema')
      expect(serialized).not.toContain('additionalProperties')
    }
  })

  // Gemini's function declarations take an OpenAPI subset and reject the whole request on any
  // unknown keyword. Seen live: "Unknown name exclusiveMinimum".
  it('uses only keywords Gemini function declarations accept', () => {
    const allowed = new Set(['type', 'description', 'enum', 'properties', 'required', 'items', 'minimum', 'maximum', 'minLength', 'maxLength', 'minItems', 'maxItems', 'nullable', 'format', 'pattern', 'anyOf'])
    const walk = (node: unknown, path: string): void => {
      if (Array.isArray(node)) return node.forEach((child, index) => walk(child, `${path}[${index}]`))
      if (node === null || typeof node !== 'object') return
      for (const [key, value] of Object.entries(node)) {
        if (path.endsWith('.properties')) {
          walk(value, `${path}.${key}`)
          continue
        }
        expect(allowed.has(key), `${path}.${key}`).toBe(true)
        walk(value, `${path}.${key}`)
      }
    }
    for (const tool of buildToolSchemas()) walk(tool.parameters, tool.name)
  })

  it('turns positive integers into a minimum and nullable unions into nullable', () => {
    const update = buildToolSchemas().find((tool) => tool.name === 'update_task')
    const props = update?.parameters['properties'] as Record<string, Record<string, unknown>>
    expect(props['id']).toMatchObject({ type: 'integer', minimum: 1 })
    expect(props['dueAt']).toMatchObject({ type: 'string', nullable: true })
    expect(JSON.stringify(update?.parameters)).not.toContain('"null"')
  })

  it('keeps a defaulted field out of required', () => {
    const queue = buildToolSchemas().find((tool) => tool.name === 'get_learning_queue')
    expect(queue).toBeDefined()
    expect(queue?.parameters['required']).toEqual(['bucket'])
  })
})

describe('GeminiProvider', () => {
  it('sends system, tools and function declarations, then parses a tool call', async () => {
    const captured: Captured[] = []
    const fetchImpl = capturingFetch(captured, () => ({
      body: {
        candidates: [{ content: { parts: [{ functionCall: { name: 'list_tasks', args: { status: 'todo' } } }] } }]
      }
    }))

    const provider = new GeminiProvider({ apiKey: 'secret', model: 'gemini-test', fetchImpl })
    const tools = buildToolSchemas()
    const first = await provider.chat({
      system: 'you are spidey',
      messages: [{ role: 'user', content: 'what is open' }],
      tools,
      maxTokens: 120
    })

    expect(captured[0].url).toMatch(/\/models\/gemini-test:generateContent$/)
    expect(captured[0].url).not.toContain('secret')
    expect(captured[0].headers['x-goog-api-key']).toBe('secret')
    const body = captured[0].body as Record<string, unknown>
    expect((body['systemInstruction'] as { parts: { text: string }[] }).parts[0].text).toBe('you are spidey')
    expect((body['tools'] as { functionDeclarations: unknown[] }[])[0].functionDeclarations).toHaveLength(26)
    expect(body['generationConfig']).toEqual({ maxOutputTokens: 120 })

    expect(first.toolCalls?.[0]).toMatchObject({ name: 'list_tasks', args: { status: 'todo' } })
    expect(first.text).toBeUndefined()
  })

  it('restates the function call and the function response for a tool result', async () => {
    const captured: Captured[] = []
    const fetchImpl = capturingFetch(captured, () => ({
      body: { candidates: [{ content: { parts: [{ functionCall: { name: 'add_task', args: { title: 'x' } } }] } }] }
    }))
    const provider = new GeminiProvider({ apiKey: 'k', model: 'm', fetchImpl })

    const first = await provider.chat({ system: 's', messages: [{ role: 'user', content: 'hi' }], tools: buildToolSchemas() })
    const id = first.toolCalls?.[0].id ?? ''
    await provider.chat({
      system: 's',
      messages: [
        { role: 'user', content: 'hi' },
        { role: 'assistant', content: '' },
        { role: 'tool', content: JSON.stringify({ id: 1, title: 'x' }), toolCallId: id }
      ]
    })

    const contents = (captured[1].body as { contents: { role: string; parts: Record<string, unknown>[] }[] }).contents
    const model = contents.find((entry) => entry.role === 'model')
    expect(model?.parts.some((part) => (part['functionCall'] as { name: string })?.name === 'add_task')).toBe(true)
    const toolTurn = contents.find((entry) =>
      entry.parts.some((part) => part['functionResponse'] !== undefined)
    )
    expect(toolTurn?.role).toBe('user')
    const response = toolTurn?.parts.find((part) => part['functionResponse'] !== undefined)?.['functionResponse'] as {
      name: string
      response: Record<string, unknown>
    }
    expect(response.name).toBe('add_task')
    expect(response.response['title']).toBe('x')
  })

  // Seen live with gemini-3.5-flash-lite: "Function call is missing a thought_signature".
  it('sends a signed function call back verbatim, with the call id on the response', async () => {
    const captured: Captured[] = []
    const signed = { functionCall: { name: 'add_task', args: { title: 'x' }, id: 'call_1' }, thoughtSignature: 'sig-abc' }
    const fetchImpl = capturingFetch(captured, () => ({ body: { candidates: [{ content: { parts: [signed] } }] } }))
    const provider = new GeminiProvider({ apiKey: 'k', model: 'm', fetchImpl })

    const first = await provider.chat({ system: 's', messages: [{ role: 'user', content: 'hi' }], tools: buildToolSchemas() })
    await provider.chat({
      system: 's',
      messages: [
        { role: 'user', content: 'hi' },
        { role: 'assistant', content: '' },
        { role: 'tool', content: '{"ok":true}', toolCallId: first.toolCalls?.[0].id }
      ]
    })

    const contents = (captured[1].body as { contents: { role: string; parts: Record<string, unknown>[] }[] }).contents
    expect(contents.find((entry) => entry.role === 'model')?.parts).toContainEqual(signed)
    const response = contents.flatMap((entry) => entry.parts).find((part) => part['functionResponse'])?.['functionResponse'] as { id?: string }
    expect(response.id).toBe('call_1')
  })

  it('never puts thought summaries in the reply', async () => {
    const fetchImpl = capturingFetch([], () => ({ body: { candidates: [{ content: { parts: [{ text: 'planning...', thought: true }, { text: 'Done.' }] } }] } }))
    const provider = new GeminiProvider({ apiKey: 'k', model: 'm', fetchImpl })
    expect((await provider.chat({ system: 's', messages: [] })).text).toBe('Done.')
  })

  it('raises a clear error on a non 200 response', async () => {
    const fetchImpl = capturingFetch([], () => ({ body: { error: 'nope' }, status: 500 }))
    const provider = new GeminiProvider({ apiKey: 'k', model: 'm', fetchImpl })
    await expect(provider.chat({ system: 's', messages: [] })).rejects.toBeInstanceOf(LLMError)
  })
})

describe('GroqProvider', () => {
  it('sends OpenAI style tools and parses tool calls', async () => {
    const captured: Captured[] = []
    const fetchImpl = capturingFetch(captured, () => ({
      body: {
        choices: [
          {
            message: {
              content: '',
              tool_calls: [{ id: 'call_1', type: 'function', function: { name: 'add_task', arguments: '{"title":"x"}' } }]
            }
          }
        ]
      }
    }))

    const provider = new GroqProvider({ apiKey: 'secret', model: 'llama-test', fetchImpl })
    const first = await provider.chat({ system: 'sys', messages: [{ role: 'user', content: 'hi' }], tools: buildToolSchemas() })

    expect(captured[0].url).toBe('https://api.groq.com/openai/v1/chat/completions')
    expect(captured[0].headers['authorization']).toBe('Bearer secret')
    expect(captured[0].body['tool_choice']).toBe('auto')
    expect((captured[0].body['tools'] as unknown[])[0]).toHaveProperty('type', 'function')
    expect(first.toolCalls?.[0]).toMatchObject({ id: 'call_1', name: 'add_task', args: { title: 'x' } })
  })

  it('rebuilds the assistant tool call before the tool message', async () => {
    const captured: Captured[] = []
    const fetchImpl = capturingFetch(captured, () => ({
      body: {
        choices: [
          {
            message: {
              content: 'let me look',
              tool_calls: [{ id: 'call_9', type: 'function', function: { name: 'list_tasks', arguments: '{}' } }]
            }
          }
        ]
      }
    }))
    const provider = new GroqProvider({ apiKey: 'k', model: 'm', fetchImpl })

    const first = await provider.chat({ system: 'sys', messages: [{ role: 'user', content: 'hi' }], tools: buildToolSchemas() })
    expect(first.text).toBe('let me look')
    await provider.chat({
      system: 'sys',
      messages: [
        { role: 'user', content: 'hi' },
        { role: 'assistant', content: 'let me look' },
        { role: 'tool', content: '[]', toolCallId: 'call_9' }
      ]
    })

    const messages = (captured[1].body as { messages: Record<string, unknown>[] }).messages
    expect(messages[0]).toEqual({ role: 'system', content: 'sys' })
    const assistant = messages.find((message) => message['role'] === 'assistant')
    const toolCalls = assistant?.['tool_calls'] as { id: string; function: { name: string } }[]
    expect(toolCalls?.[0].id).toBe('call_9')
    expect(toolCalls?.[0].function.name).toBe('list_tasks')
    expect(messages.some((message) => message['role'] === 'tool' && message['tool_call_id'] === 'call_9')).toBe(true)
  })
})

describe('postJson retries', () => {
  const reply = (status: number, body: string): Response => new Response(body, { status })

  it('retries once when the model is busy, then succeeds', async () => {
    const statuses = [503, 200]
    let calls = 0
    const fetchImpl = (async () => reply(statuses[calls++], '{"ok":true}')) as unknown as typeof fetch
    const result = await postJson('https://x.test', {}, { label: 'Gemini', fetchImpl, retryDelayMs: 0 })
    expect(result).toEqual({ ok: true })
    expect(calls).toBe(2)
  })

  it('retries a rate limit too, but only once', async () => {
    let calls = 0
    const fetchImpl = (async () => {
      calls++
      return reply(429, 'slow down')
    }) as unknown as typeof fetch
    await expect(postJson('https://x.test', {}, { label: 'Gemini', fetchImpl, retryDelayMs: 0 })).rejects.toThrow('Gemini responded 429')
    expect(calls).toBe(2)
  })

  it('does not retry other errors', async () => {
    let calls = 0
    const fetchImpl = (async () => {
      calls++
      return reply(404, 'no such model')
    }) as unknown as typeof fetch
    await expect(postJson('https://x.test', {}, { label: 'Gemini', fetchImpl, retryDelayMs: 0 })).rejects.toThrow('404')
    expect(calls).toBe(1)
  })
})
