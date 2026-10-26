// The one network seam for src/content. Everything that fetches takes a FetchText, so tests pass a
// fake and never touch the network (PRD P6: tests use saved fixtures, not live network).

export type FetchResult = { ok: boolean; status: number; text: string }
export type FetchText = (url: string) => Promise<FetchResult>

// YouTube serves a consent page or a stripped page to unknown clients, so look like a browser.
const BROWSER_HEADERS = {
  'user-agent':
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36',
  'accept-language': 'en-US,en;q=0.9'
}

export function createFetchText(fetchImpl: typeof fetch = fetch, timeoutMs = 15000): FetchText {
  return async (url: string) => {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), timeoutMs)
    try {
      const response = await fetchImpl(url, { headers: BROWSER_HEADERS, redirect: 'follow', signal: controller.signal })
      return { ok: response.ok, status: response.status, text: await response.text() }
    } catch (error) {
      return { ok: false, status: 0, text: error instanceof Error ? error.message : String(error) }
    } finally {
      clearTimeout(timer)
    }
  }
}
