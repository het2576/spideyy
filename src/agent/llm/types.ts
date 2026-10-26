// The provider contract from PRD 8.2, kept exactly as written there.
// Tool schemas travel as plain JSON Schema objects, so no provider SDK is needed: the adapters are
// thin fetch wrappers and every tool stays validated by zod in src/agent/tools.ts.

export type ToolSchema = {
  name: string
  description: string
  parameters: Record<string, unknown>
}

export type LLMMessage = {
  role: 'user' | 'assistant' | 'tool'
  content: string
  toolCallId?: string
}

export type LLMToolCall = { id: string; name: string; args: unknown }

export type LLMChatInput = {
  system: string
  messages: LLMMessage[]
  tools?: ToolSchema[]
  maxTokens?: number
}

export type LLMChatResult = { text?: string; toolCalls?: LLMToolCall[] }

export interface LLMProvider {
  chat(input: LLMChatInput): Promise<LLMChatResult>
}

export type ProviderKind = 'gemini' | 'groq'
