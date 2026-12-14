/**
 * The exclusions added after registration.
 *
 * Layer: server, tests.
 */
import { AccessLogExclusions } from './access-log-exclusions.service'

describe('AccessLogExclusions', () => {
  it('excludes nothing until one is added, then what any of them excludes', () => {
    const exclusions = new AccessLogExclusions()
    expect(exclusions.excludes('POST', '/client-reports')).toBe(false)

    exclusions.add({ excludes: (method) => method === 'PUT' })
    exclusions.add({ excludes: (_method, path) => path === '/client-reports' })

    expect(exclusions.excludes('POST', '/client-reports')).toBe(true)
    expect(exclusions.excludes('PUT', '/other')).toBe(true)
    expect(exclusions.excludes('POST', '/other')).toBe(false)
  })
})
