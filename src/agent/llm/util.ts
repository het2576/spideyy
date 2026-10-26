// Shared plumbing for the LLM adapters: a timeout wrapper and one JSON POST helper.

export class LLMError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'LLMError'
  }
}

/**
 * Races a promise against a timer. The loser is left to settle on its own; Promise.race has already
 * attached handlers to both, so an abandoned request cannot surface as an unhandled rejection.
 */
export async function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const timeout = new Promise<T>((_resolve, reject) => {
    timer = setTimeout(() => reject(new LLMError(`${label} timed out after ${ms} ms`)), ms)
  })
  try {
    return await Promise.race([promise, timeout])
  } finally {
    if (timer) clearTimeout(timer)
  }
}

export type PostOptions = {
  headers?: Record<string, string>
  label: string
  fetchImpl?: typeof fetch
  /** Pause before the one retry of a busy (503) or rate limited (429) answer. */
  retryDelayMs?: number
}

/** Statuses that mean "try again in a moment": the model is overloaded or rate limited. */
const RETRY_STATUSES = new Set([429, 503])

export async function postJson(url: string, body: unknown, options: PostOptions): Promise<unknown> {
  const doFetch = options.fetchImpl ?? fetch
  const send = (): Promise<Response> =>
    doFetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...options.headers },
      body: JSON.stringify(body)
    })

  let response = await send()
  if (RETRY_STATUSES.has(response.status)) {
    await response.text()
    await new Promise((resolve) => setTimeout(resolve, options.retryDelayMs ?? 1200))
    response = await send()
  }

  const text = await response.text()
  if (!response.ok) {
    throw new LLMError(`${options.label} responded ${response.status}: ${text.slice(0, 400)}`)
  }

  try {
    return JSON.parse(text)
  } catch {
    throw new LLMError(`${options.label} returned a response that was not JSON`)
  }
}
