// FakeLLM for the M4 golden tests: scripted replies and tool calls, plus failing and slow variants
// for the timeout and fallback paths. Test only, so it lives under tests/.
import type { LLMChatInput, LLMChatResult, LLMProvider } from '../../src/agent/llm/types'

export type ScriptStep = LLMChatResult | ((input: LLMChatInput) => LLMChatResult)

export class FakeLLM implements LLMProvider {
  readonly calls: LLMChatInput[] = []
  private readonly script: ScriptStep[]

  constructor(script: ScriptStep[] = []) {
    this.script = [...script]
  }

  push(step: ScriptStep): void {
    this.script.push(step)
  }

  async chat(input: LLMChatInput): Promise<LLMChatResult> {
    this.calls.push(input)
    const step = this.script.shift()
    if (!step) return {}
    return typeof step === 'function' ? step(input) : step
  }
}

export class FailingLLM implements LLMProvider {
  async chat(): Promise<LLMChatResult> {
    throw new Error('provider is down')
  }
}

export class SlowLLM implements LLMProvider {
  constructor(private readonly delayMs: number) {}

  async chat(): Promise<LLMChatResult> {
    await new Promise((resolve) => setTimeout(resolve, this.delayMs))
    return { text: 'too late to matter' }
  }
}
