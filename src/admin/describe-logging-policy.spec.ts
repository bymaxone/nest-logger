/**
 * Pins the logging policy summary: the defaults, the options that change it, and that it names keys
 * and patterns only.
 *
 * Layer: server, tests. The admin subpath.
 */
import { applyDefaults } from '../server/config/default-options'
import { describeLoggingPolicy } from './describe-logging-policy'

const service = { name: 'api', version: '1.0.0' }

describe('describeLoggingPolicy', () => {
  it('reports the default redaction and excluded paths', () => {
    const policy = describeLoggingPolicy({ service })

    expect(policy.redactedKeys).toEqual(expect.arrayContaining(['password', 'authorization']))
    expect(policy.redactedPaths).toEqual([])
    expect(policy.isHttpLoggingEnabled).toBe(false)
    expect(policy.excludedPathPatterns).toContain('/^\\/health$/')
  })

  it.each([
    ['nothing set', { service }],
    ['members set to undefined', { service, redactPaths: undefined, http: undefined }],
    ['an empty http object', { service, http: {} }],
    ['an unset flag inside http', { service, http: { isEnabled: undefined } }]
  ])('agrees with the options the module resolves: %s', (_, options) => {
    const resolved = applyDefaults(options as never)
    const policy = describeLoggingPolicy(options as never)

    expect(policy.redactedPaths).toEqual(resolved.redactPaths)
    expect(policy.isHttpLoggingEnabled).toBe(resolved.http.isEnabled)
    expect(policy.excludedPathPatterns).toEqual(resolved.http.excludePaths.map(String))
    expect(policy.redactedKeys.length > 0).toBe(!resolved.shouldDisableDefaultRedact)
  })

  it('reports what the options change', () => {
    const policy = describeLoggingPolicy({
      service,
      shouldDisableDefaultRedact: true,
      redactPaths: ['user.ssn'],
      http: { isEnabled: true, excludePaths: [/^\/ping$/i] }
    })

    expect(policy).toEqual({
      redactedKeys: [],
      redactedPaths: ['user.ssn'],
      isHttpLoggingEnabled: true,
      excludedPathPatterns: ['/^\\/ping$/i']
    })
  })
})
