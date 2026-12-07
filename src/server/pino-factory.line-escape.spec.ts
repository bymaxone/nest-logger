/**
 * Asserts that the line the Pino instance writes carries none of the characters JSON leaves raw,
 * that `maxEntrySizeBytes` bounds the bytes that line carries,
 * and that a `logMethod` found on `Object.prototype` is not taken as a hook of the instance.
 * Layer: server, tests.
 */
import { buildPinoInstance, baseOptions } from './__tests__/pino-factory.fixtures'
import { applyDefaults } from './config/default-options'
import type { ILogDestination } from './interfaces/log-destination.interface'
import type { BymaxLoggerModuleOptions } from './interfaces/logger-module-options.interface'
import { LogContextService } from './services/log-context.service'

/** The lines an instance writes while `emit` runs. */
async function linesOf(
  emit: (pino: ReturnType<typeof buildPinoInstance>) => void,
  options: Partial<BymaxLoggerModuleOptions> = {}
): Promise<string[]> {
  const lines: string[] = []
  const destination: ILogDestination = { name: 'lines', write: (line) => void lines.push(line) }
  const resolved = applyDefaults({ ...baseOptions, ...options })
  const pino = buildPinoInstance(resolved, new LogContextService(), [destination])
  emit(pino)
  await new Promise((resolve) => setImmediate(resolve))
  return lines
}

const SEPARATOR = String.fromCharCode(0x2028)

describe('the serialized line', () => {
  it('writes a separator in a field as its escape', async () => {
    const [line] = await linesOf((pino) => pino.info({ field: SEPARATOR }, 'm'))

    expect(line).not.toContain(SEPARATOR)
    expect(line).toContain(`"field":"${String.fromCharCode(92)}u2028"`)
  })

  /*
   * 60 separators are 180 bytes of UTF-8 and 360 in the line, so a ceiling of 256 is under the
   * second and over the first.
   */
  it('replaces a serialized field that is over the ceiling only once escaped', async () => {
    const [line] = await linesOf((pino) => pino.info({ body: SEPARATOR.repeat(60) }, 'm'), {
      maxEntrySizeBytes: 256,
      serializers: { body: (value: unknown) => value }
    })
    const { body } = JSON.parse(line ?? '') as { body: Record<string, unknown> }

    expect(body).toMatchObject({ _truncated: true, _originalSize: 362 })
  })

  it('cuts a derived exception attribute so that its bytes in the line fit', async () => {
    const [line] = await linesOf(
      (pino) => pino.error({ err: new Error(SEPARATOR.repeat(60)) }, 'm'),
      { maxEntrySizeBytes: 256, errorFormat: 'semconv' }
    )
    const written = /"exception\.message":"([^"]*)"/.exec(line ?? '')?.[1] ?? ''

    expect(written).toContain('[truncated]')
    expect(Buffer.byteLength(written, 'utf-8')).toBeLessThanOrEqual(256)
  })

  it.each([
    ['U+0001', String.fromCharCode(1)],
    ['backslashes', String.fromCharCode(92)]
  ])('holds an exception message of %s to the ceiling in the line', async (_label, ch) => {
    const [line] = await linesOf((pino) => pino.error({ err: new Error(ch.repeat(600)) }, 'm'), {
      maxEntrySizeBytes: 256,
      errorFormat: 'semconv'
    })
    const written = /"exception\.message":"((?:[^"\\]|\\.)*)"/.exec(line ?? '')?.[1] ?? ''

    expect(written).toContain('[truncated]')
    expect(Buffer.byteLength(written, 'utf-8')).toBeLessThanOrEqual(256)
    expect(Buffer.byteLength(written, 'utf-8')).toBeGreaterThan(256 - 6)
  })

  it('does not take a logMethod planted on Object.prototype', async () => {
    const planted = jest.fn()
    Object.defineProperty(Object.prototype, 'logMethod', { configurable: true, value: planted })
    try {
      const lines = await linesOf((pino) => pino.info('kept'))

      expect(planted).not.toHaveBeenCalled()
      expect(lines).toHaveLength(1)
    } finally {
      delete (Object.prototype as { logMethod?: unknown }).logMethod
    }
  })
})
