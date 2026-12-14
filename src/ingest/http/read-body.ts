/**
 * Reads the body of an ingest request without holding more than the limit.
 *
 * Layer: ingest, http. A body parser of the host may have read the stream first; then the parsed
 * value is used, and `Content-Length` is its size. With no length, or with a length that counts
 * compressed bytes, there is no size to check, so the request counts as too large.
 */
import type { IncomingMessage } from 'node:http'

/** The request as this route reads it. */
export type IngestRequest = IncomingMessage & {
  body?: unknown
  ip?: string
  host?: string
}

/** A body and its size. A size over the limit, or `NaN`, comes with no body. */
export interface ReadBody {
  readonly body: unknown
  readonly bytes: number
}

function declaredLength(req: IngestRequest): number {
  const header = req.headers['content-length']
  return header === undefined ? Number.NaN : Number(header)
}

function readStream(req: IngestRequest, limit: number): Promise<ReadBody> {
  return new Promise((resolve) => {
    const chunks: Buffer[] = []
    let bytes = 0
    const onData = (chunk: Buffer): void => {
      bytes += chunk.length
      if (bytes <= limit) {
        chunks.push(chunk)
        return
      }
      // The rest is discarded as it arrives.
      req.off('data', onData)
      req.resume()
      resolve({ body: undefined, bytes })
    }
    const unreadable = (): void => {
      resolve({ body: undefined, bytes: Number.NaN })
    }
    req.on('data', onData)
    req.on('end', () => {
      resolve({ body: Buffer.concat(chunks), bytes })
    })
    req.on('error', unreadable)
    req.on('close', unreadable)
  })
}

/** The size of a body the host parsed: its length, unless that counts the bytes before inflation. */
function parsedSize(req: IngestRequest, declared: number): number {
  const encoding = req.headers['content-encoding'] ?? 'identity'
  return encoding.toLowerCase() === 'identity' ? declared : Number.NaN
}

/**
 * The body of `req`.
 *
 * @param req - The request.
 * @param limit - The most bytes read.
 */
export async function readBody(req: IngestRequest, limit: number): Promise<ReadBody> {
  const declared = declaredLength(req)
  if (declared > limit) {
    req.resume()
    return { body: undefined, bytes: declared }
  }
  if (req.body !== undefined || req.readableEnded) {
    const bytes = parsedSize(req, declared)
    return { body: Number.isNaN(bytes) ? undefined : req.body, bytes }
  }
  return readStream(req, limit)
}
