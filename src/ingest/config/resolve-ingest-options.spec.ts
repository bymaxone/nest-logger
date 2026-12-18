/**
 * The bounds of the ingest options: each default, each limit and each refusal.
 *
 * Layer: server, tests. The ingest subpath.
 */
import { InvalidLoggerIngestOptionError, resolveIngestOptions } from './resolve-ingest-options'
import type { BymaxLoggerIngestModuleOptions } from '../interfaces/ingest-options.interface'

const SECRET = 'a-client-key-secret-of-enough-bytes'

describe('resolveIngestOptions', () => {
  it('fills every bound', () => {
    expect(resolveIngestOptions({})).toEqual({
      controller: false,
      path: 'client-reports',
      allowedOrigins: undefined,
      maxBodyBytes: 65_536,
      maxReportsPerBatch: 20,
      sampleRates: { error: 1, contract_violation: 1, web_vital: 0.1 },
      batchesPerMinute: 12,
      reportsPerMinute: 60,
      maxReportsPerSecond: 10,
      duplicateWindowSeconds: 60,
      maxDuplicatesPerWindow: 3,
      limiter: undefined,
      clientKeySecret: undefined,
      random: Math.random
    })
  })

  it.each<[keyof BymaxLoggerIngestModuleOptions, number, number]>([
    ['maxBodyBytes', 1024, 262_144],
    ['maxReportsPerBatch', 1, 50],
    ['maxReportsPerSecond', 1, 10_000],
    ['duplicateWindowSeconds', 0, 3600],
    ['maxDuplicatesPerWindow', 1, 1000]
  ])('takes %s from %d to %d and nothing outside', (option, min, max) => {
    for (const value of [min, max]) {
      expect(resolveIngestOptions({ [option]: value })).toHaveProperty([option], value)
    }
    for (const value of [min - 1, max + 1, min + 0.5]) {
      expect(() => resolveIngestOptions({ [option]: value })).toThrow(
        `[BymaxLoggerIngestModule] options.${option} is not valid`
      )
    }
  })

  it.each<['batchesPerMinute' | 'reportsPerMinute', number]>([
    ['batchesPerMinute', 600],
    ['reportsPerMinute', 6000]
  ])('takes rateLimit.%s from 1 to %d', (option, max) => {
    // A one-report batch keeps the smallest per-minute budget above the cross-field bound.
    for (const value of [1, max]) {
      expect(
        resolveIngestOptions({ maxReportsPerBatch: 1, rateLimit: { [option]: value } })
      ).toHaveProperty([option], value)
    }
    for (const value of [0, max + 1]) {
      expect(() => resolveIngestOptions({ rateLimit: { [option]: value } })).toThrow(
        `rateLimit.${option}`
      )
    }
  })

  it('refuses a per-minute report budget below the largest batch it must admit', () => {
    // Scenario: a batch bigger than the budget is rate limited on an idle client, on every retry.
    expect(() =>
      resolveIngestOptions({ maxReportsPerBatch: 6, rateLimit: { reportsPerMinute: 5 } })
    ).toThrow(
      '[BymaxLoggerIngestModule] options.rateLimit.reportsPerMinute is not valid: it must be at least options.maxReportsPerBatch (5 < 6)'
    )
    expect(() => resolveIngestOptions({ rateLimit: { reportsPerMinute: 19 } })).toThrow(
      'options.rateLimit.reportsPerMinute is not valid: it must be at least options.maxReportsPerBatch (19 < 20)'
    )
  })

  it('takes a per-minute report budget equal to the largest batch', () => {
    // Protects the inclusive bound: one full batch per minute is a usable budget.
    expect(
      resolveIngestOptions({ maxReportsPerBatch: 6, rateLimit: { reportsPerMinute: 6 } })
    ).toMatchObject({ maxReportsPerBatch: 6, reportsPerMinute: 6 })
    expect(resolveIngestOptions({ rateLimit: { reportsPerMinute: 20 } })).toHaveProperty(
      'reportsPerMinute',
      20
    )
  })

  it.each(['error', 'contract_violation', 'web_vital'] as const)(
    'takes a %s sample rate from 0 to 1',
    (kind) => {
      for (const value of [0, 1]) {
        expect(resolveIngestOptions({ sampleRates: { [kind]: value } }).sampleRates[kind]).toBe(
          value
        )
      }
      for (const value of [-0.1, 1.1, Number.NaN]) {
        expect(() => resolveIngestOptions({ sampleRates: { [kind]: value } })).toThrow(
          `sampleRates.${kind}`
        )
      }
    }
  )

  it.each<[string, Record<string, unknown>]>([
    ['sampleRates', { sampleRates: { other: 1 } }],
    ['path', { path: '/client-reports' }],
    ['path', { path: 'a//b' }],
    ['path', { path: 'a/:id' }],
    ['path', { path: '' }],
    ['path', { path: 7 }],
    ['allowedOrigins', { allowedOrigins: [] }],
    ['allowedOrigins', { allowedOrigins: 'https://app.example' }],
    ['allowedOrigins', { allowedOrigins: ['https://app.example/'] }],
    ['allowedOrigins', { allowedOrigins: ['*'] }],
    ['allowedOrigins', { allowedOrigins: ['ftp://app.example'] }],
    ['allowedOrigins', { allowedOrigins: [7] }],
    ['limiter', { limiter: {}, clientKeySecret: SECRET }],
    ['random', { random: 0.5 }],
    ['clientKeySecret', { clientKeySecret: 'fifteen-bytes!!' }],
    ['clientKeySecret', { clientKeySecret: 1234567890123456 }],
    ['clientKeySecret', { limiter: { consume: () => ({ allowed: true }) } }]
  ])('refuses %s without naming its value', (option, options) => {
    expect(() => resolveIngestOptions(options as BymaxLoggerIngestModuleOptions)).toThrow(
      new InvalidLoggerIngestOptionError(option)
    )
  })

  it.each([null, 'x'])('refuses %s in place of the options', (options) => {
    expect(() => resolveIngestOptions(options as never)).toThrow('options.options')
  })

  it('copies what the host passed', () => {
    const origins = ['https://app.example', 'http://localhost:3000']
    const bytes = new Uint8Array(16).fill(1)
    const resolved = resolveIngestOptions({
      allowedOrigins: origins,
      clientKeySecret: bytes,
      controller: true,
      path: 'telemetry/browser'
    })
    origins.push('https://later.example')
    bytes.fill(2)

    expect(resolved.allowedOrigins).toEqual(['https://app.example', 'http://localhost:3000'])
    expect([...(resolved.clientKeySecret as Uint8Array)]).toEqual(Array(16).fill(1))
    expect(Object.isFrozen(resolved)).toBe(true)
    expect(resolved).toMatchObject({ controller: true, path: 'telemetry/browser' })
  })

  it('refuses a list of origins with one that is none, under the name of its error', () => {
    const resolve = () => resolveIngestOptions({ allowedOrigins: ['https://a.example', 'nope'] })

    expect(resolve).toThrow(
      expect.objectContaining({ name: 'InvalidLoggerIngestOptionError' }) as Error
    )
  })
})
