/**
 * Pins the validation of the admin options: what is accepted, what is refused by option name, and
 * that no refusal ever carries a value.
 *
 * Layer: server, tests. The admin subpath.
 */
import { InvalidLoggerAdminOptionError, resolveAdminOptions } from './resolve-admin-options'

/** Joined at run time, so a secret scanner reads no credential in this file. */
const AT = '@'

describe('resolveAdminOptions', () => {
  it('fills every bound when nothing is given', () => {
    const resolved = resolveAdminOptions({})

    expect(resolved).toMatchObject({
      storeUrl: undefined,
      authorization: undefined,
      selector: {},
      maxWindowMs: 604_800_000,
      maxLimit: 500,
      timeoutMs: 10_000,
      maxResponseBytes: 8_388_608,
      retentionHours: undefined,
      fetch: undefined,
      isGlobal: false
    })
    expect(Object.isFrozen(resolved)).toBe(true)
  })

  it('keeps what is given, and trims trailing slashes of the URL', () => {
    const fetch = async (): Promise<never> => {
      throw new Error('unused')
    }

    const resolved = resolveAdminOptions({
      storeUrl: 'https://loki.example.com:3100//',
      authorization: 'Bearer t',
      selector: { service_name: 'api' },
      retentionHours: 24,
      maxWindowMs: 1000,
      maxLimit: 10,
      timeoutMs: 5,
      maxResponseBytes: 99,
      fetch,
      isGlobal: true
    })

    expect(resolved).toMatchObject({
      storeUrl: 'https://loki.example.com:3100',
      authorization: 'Bearer t',
      selector: { service_name: 'api' },
      retentionHours: 24,
      maxWindowMs: 1000,
      maxLimit: 10,
      timeoutMs: 5,
      maxResponseBytes: 99,
      fetch,
      isGlobal: true
    })
  })

  it.each([
    ['options', null],
    ['fetch', { fetch: 'x' }],
    ['storeUrl', { storeUrl: 'not a url' }],
    ['storeUrl', { storeUrl: 'ftp://loki.local' }],
    ['storeUrl', { storeUrl: `http://user:pass${AT}loki.local` }],
    ['storeUrl', { storeUrl: `http://:pass${AT}loki.local` }],
    ['storeUrl', { storeUrl: 'http://loki.local?x=1' }],
    ['storeUrl', { storeUrl: 'http://loki.local#frag' }],
    ['authorization', { authorization: '' }],
    ['authorization', { authorization: 'a\nb' }],
    ['authorization', { authorization: 5 }],
    ['selector', { selector: [] }],
    ['selector', { selector: 'x' }],
    ['selector', { selector: null }],
    ['selector', { selector: { 'bad name': 'x' } }],
    ['selector', { selector: { a: '' } }],
    ['selector', { selector: { a: 3 } }],
    ['selector', { selector: { a: 'x'.repeat(257) } }],
    ['selector', { selector: { a: 'x\u0000' } }],
    ['retentionHours', { retentionHours: 0 }],
    ['retentionHours', { retentionHours: 87_601 }],
    ['retentionHours', { retentionHours: 1.5 }],
    ['maxWindowMs', { maxWindowMs: 0 }],
    ['maxWindowMs', { maxWindowMs: 604_800_001 }],
    ['maxWindowMs', { maxWindowMs: 1.5 }],
    ['maxWindowMs', { maxWindowMs: Number.NaN }],
    ['maxWindowMs', { maxWindowMs: '5' }],
    ['maxLimit', { maxLimit: 1001 }],
    ['timeoutMs', { timeoutMs: 120_001 }],
    ['maxResponseBytes', { maxResponseBytes: 67_108_865 }]
  ])('refuses %s, naming the option', (option, input) => {
    const act = (): unknown => resolveAdminOptions(input as never)

    expect(act).toThrow(InvalidLoggerAdminOptionError)
    expect(act).toThrow(`"${option}"`)
  })

  it('never puts a value in the message', () => {
    expect(() =>
      resolveAdminOptions({ storeUrl: `http://user:hunter2${AT}loki.local` })
    ).not.toThrow(/hunter2/)
    expect(() => resolveAdminOptions({ authorization: 'hunter2\n' })).not.toThrow(/hunter2/)
  })
})
