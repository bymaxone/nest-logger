/**
 * Helpers the admin specs share: a store that answers from a script and records what it was asked.
 *
 * Layer: admin, tests.
 */
import type { LogQueryFetch } from './interfaces/admin-options.interface'

/** One request the fake store received. */
export interface SeenRequest {
  url: URL
  method: string
  headers: Record<string, string>
}

/** A body as a stream of the given chunks, the way `fetch` hands one over. */
export function streamOf(...chunks: string[]): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder()
  return new ReadableStream<Uint8Array>({
    start(controller): void {
      for (const chunk of chunks) controller.enqueue(encoder.encode(chunk))
      controller.close()
    }
  })
}

/** A fetch that answers each call with the next body (or status) and records the requests. */
export function fakeStore(...answers: (unknown | { refuse: number } | Error)[]): {
  fetch: LogQueryFetch
  seen: SeenRequest[]
} {
  const seen: SeenRequest[] = []
  let index = 0
  const fetch: LogQueryFetch = async (url, init) => {
    seen.push({ url: new URL(url), method: init.method, headers: init.headers })
    const answer = answers[Math.min(index, answers.length - 1)]
    index += 1
    if (answer instanceof Error) throw answer
    if (typeof answer === 'object' && answer !== null && 'refuse' in answer) {
      return { ok: false, status: (answer as { refuse: number }).refuse, body: null }
    }
    return { ok: true, status: 200, body: streamOf(JSON.stringify(answer)) }
  }
  return { fetch, seen }
}

/** A `query_range` answer holding the given streams. */
export function rangeAnswer(
  ...streams: { labels: Record<string, string>; values: [string, string][] }[]
): unknown {
  return {
    status: 'success',
    data: {
      resultType: 'streams',
      result: streams.map((s) => ({ stream: s.labels, values: s.values }))
    }
  }
}
