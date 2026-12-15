/**
 * The page and the server cleaning the same text: whatever the page sends, the server's own
 * cleaning leaves no payload prefix of a token the page was given, and no header with its dot after
 * it. A header cut short, with no dot, names an algorithm and carries no secret.
 *
 * Layer: shared, tests. A fixed seed makes the corpus the same on every run; a gap between what the
 * page recognises and what the server recognises fails here and not in a review.
 */
import { cleanLine } from '../ingest/utils/clean-text'
import { oneLine, stack } from './clean'

/** A small seeded generator: the same sequence for the same seed. */
function seeded(seed: number): () => number {
  let state = seed
  return () => {
    state = (state + 0x6d2b79f5) | 0
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state)
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296
  }
}

const HEADERS = [
  '{"alg":"HS256","typ":"JWT"}',
  '{\n"alg":"HS256"}',
  '{ "alg" : "HS256" }',
  '{\t"typ":"JWT","alg":"none"}',
  '{"ALG":"HS256"}',
  '﻿{"alg":"HS256"}',
  ' {\r\n  "alg": "RS256"\r\n}'
]
const CONTROLS = ['', '\u0000', '\u001f', '\u007f', '‮', '‎']
const BASE64URL = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_'
const CAPS = [64, 128, 256, 1_024]

function text(random: () => number, size: number): string {
  return Array.from({ length: size }, () => BASE64URL[Math.floor(random() * 64)]).join('')
}

interface Token {
  /** What the page is given. */
  readonly given: string
  /** The header, as the server reads it once the controls are gone. */
  readonly header: string
  /** The first characters of the payload. */
  readonly payload: string
}

function token(random: () => number): Token {
  const header = Buffer.from(HEADERS[Math.floor(random() * HEADERS.length)] ?? '').toString(
    'base64url'
  )
  const control = CONTROLS[Math.floor(random() * CONTROLS.length)] ?? ''
  const at = Math.floor(random() * 9)
  const payload = text(random, 20 + Math.floor(random() * 3_000))
  const signature = text(random, 43)
  return {
    given: `${header.slice(0, at)}${control}${header.slice(at)}.${payload}.${signature}`,
    header,
    payload
  }
}

/** The text whose cut lands at a place a random draw chooses: before, in or after the token. */
function around(random: () => number, given: string, cap: number): string {
  const lead = Math.floor(random() * (cap + 40))
  const prefix = lead > 0 ? `${'x'.repeat(Math.max(0, lead - 8))}Error: ` : ''
  const tail = random() < 0.3 ? '' : ' tail'
  return `${prefix}${given}${tail}`
}

describe('the page cleans text so that the server leaves no token prefix of it', () => {
  it('keeps the header and the payload of a token out of what the server leaves, over a seeded corpus', () => {
    const random = seeded(416)
    const leaks: string[] = []
    for (let each = 0; each < 600; each++) {
      const { given, header, payload } = token(random)
      const cap = CAPS[Math.floor(random() * CAPS.length)] ?? 64
      const value = around(random, given, cap)
      const sent = [oneLine(value, cap), stack(`${value}\n    at f`, 50, cap)]
      if (sent.some((out) => out.length > cap)) leaks.push(`over cap=${cap} case=${each}`)
      const seen = [
        ['oneLine', cleanLine(oneLine(value, cap), '[REDACTED]')],
        ['stack', cleanLine(stack(`${value}\n    at f`, 50, cap), '[REDACTED]')]
      ] as const
      for (const [way, out] of seen) {
        if (out.includes(payload.slice(0, 8)) || out.includes(`${header.slice(-12)}.`)) {
          leaks.push(`${way} cap=${cap} case=${each}`)
        }
      }
    }
    expect(leaks).toEqual([])
  })

  it('never sends more than the limit, wherever the cut lands on a short dotted run', () => {
    const over: string[] = []
    for (const cap of CAPS) {
      for (let offset = 0; offset <= 14; offset++) {
        const value = `${'m'.repeat(cap - offset)} a.bxy.z tail`
        const sent = [oneLine(value, cap), stack(`${value}\n    at f`, 50, cap)]
        if (sent.some((out) => out.length > cap)) over.push(`cap=${cap} offset=${offset}`)
      }
    }
    expect(over).toEqual([])
  })
})
